/**
 * FVS - Conector Supabase REST API para GitHub Pages
 */

const SUPABASE_URL = 'https://jvbkvtmwmzffjcxikdrr.supabase.co';
const SUPABASE_REST_URL = 'https://jvbkvtmwmzffjcxikdrr.supabase.co/rest/v1/';
const SUPABASE_PUBLISHABLE_KEY = 'PEGA_AQUI_TU_PUBLISHABLE_KEY_COMPLETA';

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
    const payload = {
      id,
      titulo: item.titulo,
      fecha: item.fecha || todayStrLocal(),
      asignado: item.asignado || item.quien || 'Papá',
      completada: Boolean(item.completada !== undefined ? item.completada : item.hecho)
    };
    return sbRequest('tareas?on_conflict=id', 'POST', payload, {
      'Prefer': 'resolution=merge-duplicates,return=representation'
    });
  },

  async toggleTarea(id, completada) {
    return sbRequest(`tareas?id=eq.${encodeURIComponent(id)}`, 'PATCH', {
      completada: Boolean(completada)
    }, { 'Prefer': 'return=representation' });
  },

  async deleteTarea(id) {
    return sbRequest(`tareas?id=eq.${encodeURIComponent(id)}`, 'DELETE');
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
    return sbRequest('gastos?on_conflict=id', 'POST', payload, {
      'Prefer': 'resolution=merge-duplicates,return=representation'
    });
  },

  async toggleGastoPagado(id, pagado) {
    const patch = { pagado: Boolean(pagado) };
    if (pagado) patch.fecha = todayStrLocal();
    return sbRequest(`gastos?id=eq.${encodeURIComponent(id)}`, 'PATCH', patch, {
      'Prefer': 'return=representation'
    });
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

        result = {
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
        break;
      }

      /* TAREAS (PENDIENTES) */
      case 'savePendiente':
      case 'saveTarea': {
        await FVS_DB.saveTarea(args[0]);
        result = await window.runServer('getAllData');
        break;
      }
      case 'togglePendiente':
      case 'toggleTarea': {
        await FVS_DB.toggleTarea(args[0], args[1]);
        result = await window.runServer('getAllData');
        break;
      }
      case 'deletePendiente':
      case 'deleteTarea': {
        await FVS_DB.deleteTarea(args[0]);
        result = await window.runServer('getAllData');
        break;
      }

      /* GASTOS CORRIENTES */
      case 'saveGasto': {
        await FVS_DB.saveGasto(args[0]);
        result = await window.runServer('getAllData');
        break;
      }
      case 'toggleGastoPagado': {
        await FVS_DB.toggleGastoPagado(args[0], args[1]);
        result = await window.runServer('getAllData');
        break;
      }

      /* MENÚ, CALENDARIO Y COMPRAS (si las tablas existen en Supabase) */
      case 'addMenuToCalendar': {
        const id = 'cal_' + Date.now();
        await sbRequest('calendario', 'POST', {
          id, dia: args[0], comida: args[1], plato_id: args[2], plato_nombre: args[3]
        });
        result = await window.runServer('getAllData');
        break;
      }
      case 'removeMenuFromCalendar': {
        await sbRequest(`calendario?id=eq.${encodeURIComponent(args[0])}`, 'DELETE');
        result = await window.runServer('getAllData');
        break;
      }
      case 'savePlato': {
        const p = args[0];
        const id = p.id || ('pl_' + Date.now());
        await sbRequest('catalogo?on_conflict=id', 'POST', {
          id, nombre: p.nombre, proteinas: p.proteinas || [], tipos: p.tipos || ['Hacer']
        }, { 'Prefer': 'resolution=merge-duplicates' });
        result = await window.runServer('getAllData');
        break;
      }
      case 'deletePlato': {
        await sbRequest(`catalogo?id=eq.${encodeURIComponent(args[0])}`, 'DELETE');
        result = await window.runServer('getAllData');
        break;
      }
      case 'fetchUrlMetadata': {
        result = await fetchUrlMetadataClient(args[0]);
        break;
      }
      case 'saveCompra': {
        const c = args[0];
        const id = c.id || ('cmp_' + Date.now());
        await sbRequest('compras?on_conflict=id', 'POST', {
          id,
          nombre: c.nombre,
          precio: Number(c.precio) || 0,
          quien: c.quien || 'Papá',
          comprado: Boolean(c.comprado),
          url: c.url || '',
          imagen: c.imagen || '',
          fecha: c.fecha || todayStrLocal()
        }, { 'Prefer': 'resolution=merge-duplicates' });
        result = await window.runServer('getAllData');
        break;
      }
      case 'toggleCompra': {
        await sbRequest(`compras?id=eq.${encodeURIComponent(args[0])}`, 'PATCH', {
          comprado: Boolean(args[1])
        });
        result = await window.runServer('getAllData');
        break;
      }
      case 'deleteCompra': {
        await sbRequest(`compras?id=eq.${encodeURIComponent(args[0])}`, 'DELETE');
        result = await window.runServer('getAllData');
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