/**
 * FVS - Conector Supabase REST API optimizado (sin re-fetch en cada clic)
 */

const SUPABASE_URL = 'https://jvbkvtmwmzffjcxikdrr.supabase.co';
const SUPABASE_REST_URL = 'https://jvbkvtmwmzffjcxikdrr.supabase.co/rest/v1/';
const SUPABASE_PUBLISHABLE_KEY = 'PEGA_AQUI_TU_PUBLISHABLE_KEY_COMPLETA';

let _cache = { catalogo: [], calendario: [], compras: [], pendientes: [], gastos: [] };

async function sbRequest(endpoint, method = 'GET', body = null, extraHeaders = {}) {
  if (!SUPABASE_PUBLISHABLE_KEY || SUPABASE_PUBLISHABLE_KEY.includes('PEGA_AQUI')) {
    if (typeof showApiWarning === 'function') {
      showApiWarning('⚠️ Falta pegar tu Publishable key en db.js.');
    }
    throw new Error('Falta SUPABASE_PUBLISHABLE_KEY en db.js');
  }

  const headers = {
    'apikey': SUPABASE_PUBLISHABLE_KEY,
    'Authorization': `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
    'Content-Type': 'application/json',
    ...extraHeaders
  };

  const options = { method, headers };
  if (body !== null) options.body = JSON.stringify(body);

  const res = await fetch(`${SUPABASE_REST_URL}${endpoint}`, options);
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase ${res.status}: ${errText}`);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function safeSelect(endpoint) {
  try {
    return (await sbRequest(endpoint)) || [];
  } catch (e) {
    return [];
  }
}

function todayStrLocal() {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

async function fetchUrlMetadataClient(url) {
  try {
    if (!url || !/^https?:\/\//i.test(url.trim())) return { success: false };
    const res = await fetch(`https://api.microlink.io?url=${encodeURIComponent(url.trim())}`);
    const json = await res.json();
    if (json.status !== 'success' || !json.data || !json.data.title) {
      return { success: false };
    }
    return {
      success: true,
      nombre: json.data.title.trim().slice(0, 90),
      precio: 0,
      imagen: (json.data.image && json.data.image.url) ? json.data.image.url : ''
    };
  } catch (e) {
    return { success: false };
  }
}

function upsertLocal(list, item) {
  const idx = list.findIndex(x => x.id === item.id);
  if (idx >= 0) list[idx] = item;
  else list.push(item);
}

const FVS_DB = {
  async getTareas() {
    const rows = (await sbRequest('tareas?select=*&order=id.asc')) || [];
    return rows.map(r => ({
      id: r.id,
      titulo: r.titulo,
      fecha: r.fecha || '',
      quien: r.asignado || 'Papá',
      asignado: r.asignado || 'Papá',
      hecho: Boolean(r.completada),
      completada: Boolean(r.completada)
    }));
  },

  async saveTarea(item) {
    const id = item.id || ('tar_' + Date.now());
    const completada = Boolean(item.completada !== undefined ? item.completada : item.hecho);
    const asignado = item.asignado || item.quien || 'Papá';
    const payload = { id, titulo: item.titulo, fecha: item.fecha || todayStrLocal(), asignado, completada };
    await sbRequest('tareas?on_conflict=id', 'POST', payload, { 'Prefer': 'resolution=merge-duplicates' });
    return { ...payload, quien: asignado, hecho: completada };
  },

  async toggleTarea(id, completada) {
    await sbRequest(`tareas?id=eq.${encodeURIComponent(id)}`, 'PATCH', { completada: Boolean(completada) });
  },

  async deleteTarea(id) {
    await sbRequest(`tareas?id=eq.${encodeURIComponent(id)}`, 'DELETE');
  },

  async getGastos() {
    const rows = (await sbRequest('gastos?select=*&order=id.asc')) || [];
    return rows.map(r => ({
      id: r.id,
      servicio: r.servicio,
      monto: Number(r.monto) || 0,
      fecha: r.fecha || '',
      quien: r.quien || 'Papá',
      pagado: Boolean(r.pagado)
    }));
  },

  async saveGasto(item) {
    const id = item.id || ('gas_' + Date.now());
    const payload = {
      id,
      servicio: item.servicio,
      monto: Number(item.monto) || 0,
      fecha: item.fecha || todayStrLocal(),
      quien: item.quien || 'Papá',
      pagado: Boolean(item.pagado)
    };
    await sbRequest('gastos?on_conflict=id', 'POST', payload, { 'Prefer': 'resolution=merge-duplicates' });
    return payload;
  },

  async toggleGastoPagado(id, pagado) {
    const patch = { pagado: Boolean(pagado) };
    if (pagado) patch.fecha = todayStrLocal();
    await sbRequest(`gastos?id=eq.${encodeURIComponent(id)}`, 'PATCH', patch);
    return patch;
  }
};

window.FVS_DB = FVS_DB;

window.runServer = async function(action, ...args) {
  if (typeof setLoading === 'function') setLoading(true);
  try {
    let result;

    switch (action) {
      case 'getAllData': {
        const [tareas, gastos, catalogo, calendario, compras] = await Promise.all([
          FVS_DB.getTareas(),
          FVS_DB.getGastos(),
          safeSelect('catalogo?select=*&order=id.asc'),
          safeSelect('calendario?select=*&order=id.asc'),
          safeSelect('compras?select=*&order=id.asc')
        ]);

        _cache = {
          catalogo: catalogo || [],
          calendario: (calendario || []).map(c => ({
            id: c.id,
            dia: c.dia,
            comida: c.comida,
            platoId: c.plato_id,
            platoNombre: c.plato_nombre
          })),
          compras: (compras || []).map(c => ({ ...c, precio: Number(c.precio) || 0 })),
          pendientes: tareas,
          gastos
        };
        result = _cache;
        break;
      }

      /* TAREAS (PENDIENTES) */
      case 'savePendiente':
      case 'saveTarea': {
        const saved = await FVS_DB.saveTarea(args[0]);
        upsertLocal(_cache.pendientes, saved);
        result = _cache;
        break;
      }
      case 'togglePendiente':
      case 'toggleTarea': {
        const item = _cache.pendientes.find(x => x.id === args[0]);
        if (item) { item.hecho = Boolean(args[1]); item.completada = Boolean(args[1]); }
        await FVS_DB.toggleTarea(args[0], args[1]);
        result = _cache;
        break;
      }
      case 'deletePendiente':
      case 'deleteTarea': {
        _cache.pendientes = _cache.pendientes.filter(x => x.id !== args[0]);
        await FVS_DB.deleteTarea(args[0]);
        result = _cache;
        break;
      }

      /* GASTOS CORRIENTES */
      case 'saveGasto': {
        const saved = await FVS_DB.saveGasto(args[0]);
        upsertLocal(_cache.gastos, saved);
        result = _cache;
        break;
      }
      case 'toggleGastoPagado': {
        const patch = await FVS_DB.toggleGastoPagado(args[0], args[1]);
        const item = _cache.gastos.find(x => x.id === args[0]);
        if (item) Object.assign(item, patch);
        result = _cache;
        break;
      }

      /* MENÚ, CALENDARIO Y COMPRAS */
      case 'addMenuToCalendar': {
        const id = 'cal_' + Date.now();
        await sbRequest('calendario', 'POST', {
          id, dia: args[0], comida: args[1], plato_id: args[2], plato_nombre: args[3]
        });
        _cache.calendario.push({ id, dia: args[0], comida: args[1], platoId: args[2], platoNombre: args[3] });
        result = _cache;
        break;
      }
      case 'removeMenuFromCalendar': {
        _cache.calendario = _cache.calendario.filter(x => x.id !== args[0]);
        await sbRequest(`calendario?id=eq.${encodeURIComponent(args[0])}`, 'DELETE');
        result = _cache;
        break;
      }
      case 'savePlato': {
        const p = args[0];
        const id = p.id || ('pl_' + Date.now());
        const item = { id, nombre: p.nombre, proteinas: p.proteinas || [], tipos: p.tipos || ['Hacer'] };
        await sbRequest('catalogo?on_conflict=id', 'POST', item, { 'Prefer': 'resolution=merge-duplicates' });
        upsertLocal(_cache.catalogo, item);
        result = _cache;
        break;
      }
      case 'deletePlato': {
        _cache.catalogo = _cache.catalogo.filter(x => x.id !== args[0]);
        await sbRequest(`catalogo?id=eq.${encodeURIComponent(args[0])}`, 'DELETE');
        result = _cache;
        break;
      }
      case 'fetchUrlMetadata': {
        result = await fetchUrlMetadataClient(args[0]);
        break;
      }
      case 'saveCompra': {
        const c = args[0];
        const id = c.id || ('cmp_' + Date.now());
        const item = {
          id,
          nombre: c.nombre,
          precio: Number(c.precio) || 0,
          quien: c.quien || 'Papá',
          comprado: Boolean(c.comprado),
          url: c.url || '',
          imagen: c.imagen || '',
          fecha: c.fecha || todayStrLocal()
        };
        await sbRequest('compras?on_conflict=id', 'POST', item, { 'Prefer': 'resolution=merge-duplicates' });
        upsertLocal(_cache.compras, item);
        result = _cache;
        break;
      }
      case 'toggleCompra': {
        const item = _cache.compras.find(x => x.id === args[0]);
        if (item) item.comprado = Boolean(args[1]);
        await sbRequest(`compras?id=eq.${encodeURIComponent(args[0])}`, 'PATCH', { comprado: Boolean(args[1]) });
        result = _cache;
        break;
      }
      case 'deleteCompra': {
        _cache.compras = _cache.compras.filter(x => x.id !== args[0]);
        await sbRequest(`compras?id=eq.${encodeURIComponent(args[0])}`, 'DELETE');
        result = _cache;
        break;
      }

      default:
        throw new Error('Acción no válida: ' + action);
    }

    const warn = document.getElementById('api-warning');
    if (warn) warn.style.display = 'none';
    if (typeof setLoading === 'function') setLoading(false);
    return result;
  } catch (err) {
    if (typeof setLoading === 'function') setLoading(false);
    if (typeof showApiWarning === 'function') {
      showApiWarning('Error con Supabase: ' + err.message);
    }
    throw err;
  }
};
