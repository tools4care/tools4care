// src/utils/offlineDB.js
import localforage from 'localforage';
import { normalizeOfflinePayment, normalizeOfflineSale } from '../lib/offlineQueue';

// Configurar almacén local
localforage.config({
  name: 'tools4care',
  storeName: 'ventas_offline',
  description: 'Almacenamiento offline para ventas'
});

// Tiempo máximo de cache antes de refrescar (en ms)
const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

function cacheEsValido(timestamp) {
  if (!timestamp) return false;
  return (Date.now() - new Date(timestamp).getTime()) < CACHE_TTL_MS;
}

function createQueueId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

let queueMigrationPromise = null;

// ==================== VENTAS PENDIENTES ====================

export async function guardarVentaOffline(venta) {
  try {
    const ventasPendientes = await obtenerVentasPendientes();
    const nuevaVenta = normalizeOfflineSale({
      ...venta,
      _offline_timestamp: new Date().toISOString(),
      _sincronizada: false
    }, createQueueId);
    ventasPendientes.push(nuevaVenta);
    await localforage.setItem('ventas_pendientes', ventasPendientes);
    return nuevaVenta;
  } catch (error) {
    console.error('Error guardando venta offline:', error);
    throw error;
  }
}

export async function obtenerVentasPendientes() {
  try {
    const ventas = await localforage.getItem('ventas_pendientes');
    return ventas || [];
  } catch (error) {
    console.error('Error obteniendo ventas pendientes:', error);
    return [];
  }
}

export async function marcarVentaSincronizada(offlineId) {
  try {
    const ventas = await obtenerVentasPendientes();
    const ventasActualizadas = ventas.filter(v => v._offline_id !== offlineId);
    await localforage.setItem('ventas_pendientes', ventasActualizadas);
    return true;
  } catch (error) {
    console.error('Error marcando venta sincronizada:', error);
    return false;
  }
}

export async function migrarColasOfflineLegacy() {
  if (queueMigrationPromise) return queueMigrationPromise;
  queueMigrationPromise = (async () => {
    const [salesRaw, paymentsRaw] = await Promise.all([
      localforage.getItem('ventas_pendientes'),
      localforage.getItem('pagos_pendientes'),
    ]);
    const sales = Array.isArray(salesRaw) ? salesRaw : [];
    const payments = Array.isArray(paymentsRaw) ? paymentsRaw : [];
    const normalizedSales = sales.map((sale) => normalizeOfflineSale(sale, createQueueId));
    const normalizedPayments = payments.map((payment) => normalizeOfflinePayment(payment, createQueueId));
    const salesChanged = normalizedSales.some((sale, index) =>
      sale.transaction_id !== sales[index]?.transaction_id ||
      sale._offline_id !== sales[index]?._offline_id ||
      sale._queue_schema_version !== sales[index]?._queue_schema_version
    );
    const paymentsChanged = normalizedPayments.some((payment, index) =>
      payment.transaction_id !== payments[index]?.transaction_id ||
      payment.payment_batch_id !== payments[index]?.payment_batch_id ||
      payment._offline_id !== payments[index]?._offline_id ||
      payment._queue_schema_version !== payments[index]?._queue_schema_version
    );
    if (salesChanged) await localforage.setItem('ventas_pendientes', normalizedSales);
    if (paymentsChanged) await localforage.setItem('pagos_pendientes', normalizedPayments);
    return { sales: normalizedSales, payments: normalizedPayments, salesChanged, paymentsChanged };
  })();
  try {
    return await queueMigrationPromise;
  } finally {
    queueMigrationPromise = null;
  }
}

// ==================== CACHE DE DATOS ====================

export async function guardarInventarioCache(inventario) {
  try {
    await localforage.setItem('cache_inventario', {
      data: inventario,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error guardando inventario en cache:', error);
  }
}

export async function obtenerInventarioCache() {
  try {
    const cache = await localforage.getItem('cache_inventario');
    return cache?.data || [];
  } catch (error) {
    console.error('Error obteniendo inventario de cache:', error);
    return [];
  }
}

export async function guardarClientesCache(clientes) {
  try {
    await localforage.setItem('cache_clientes', {
      data: clientes,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error guardando clientes en cache:', error);
  }
}

export async function obtenerClientesCache() {
  try {
    const cache = await localforage.getItem('cache_clientes');
    return cache?.data || [];
  } catch (error) {
    console.error('Error obteniendo clientes de cache:', error);
    return [];
  }
}

export async function obtenerMetaClientesCache() {
  try {
    const cache = await localforage.getItem('cache_clientes');
    return {
      count: Array.isArray(cache?.data) ? cache.data.length : 0,
      timestamp: cache?.timestamp || null,
    };
  } catch {
    return { count: 0, timestamp: null };
  }
}

export async function ajustarClienteBalanceLocal(clienteId, deltaBalance = 0) {
  if (!clienteId || !Number.isFinite(Number(deltaBalance))) return null;

  const cache = await localforage.getItem('cache_clientes');
  const data = Array.isArray(cache?.data) ? cache.data : [];
  if (data.length === 0) return null;

  let updatedClient = null;
  const next = data.map((cliente) => {
    if (cliente.id !== clienteId) return cliente;
    const current = Number(cliente._saldo_real ?? cliente.balance ?? cliente.saldo ?? 0);
    const nextBalance = Math.max(0, Number((current + Number(deltaBalance)).toFixed(2)));
    updatedClient = {
      ...cliente,
      balance: nextBalance,
      _saldo_real: nextBalance,
      _offline_balance_adjusted_at: new Date().toISOString(),
    };
    return updatedClient;
  });

  if (!updatedClient) return null;
  await localforage.setItem('cache_clientes', {
    ...cache,
    data: next,
    timestamp: new Date().toISOString(),
  });
  return updatedClient;
}

export async function clientesCacheEsValido() {
  try {
    const cache = await localforage.getItem('cache_clientes');
    return cache?.timestamp ? cacheEsValido(cache.timestamp) : false;
  } catch {
    return false;
  }
}

export async function obtenerFechaCacheClientes() {
  try {
    const cache = await localforage.getItem('cache_clientes');
    return cache?.timestamp || null;
  } catch {
    return null;
  }
}

// ==================== CACHE DE DEUDAS (ventas pendientes/parciales) ====================

export async function guardarDeudaCache(ventasConDeuda) {
  try {
    await localforage.setItem('cache_deudas', {
      data: ventasConDeuda,
      timestamp: new Date().toISOString(),
      total: ventasConDeuda.length,
    });
  } catch (error) {
    console.error('Error guardando deudas en cache:', error);
  }
}

export async function obtenerDeudaCache() {
  try {
    const cache = await localforage.getItem('cache_deudas');
    return cache?.data || [];
  } catch (error) {
    console.error('Error obteniendo deudas de cache:', error);
    return [];
  }
}

// ==================== CACHE DE INVENTARIO (para ventas offline) ====================

export async function guardarInventarioVan(vanId, productos) {
  try {
    await localforage.setItem(`inventario_van_${vanId}`, {
      data: productos,
      timestamp: new Date().toISOString(),
      vanId
    });
  } catch (error) {
    console.error('Error guardando inventario de van:', error);
  }
}

export async function obtenerInventarioVan(vanId) {
  try {
    const cache = await localforage.getItem(`inventario_van_${vanId}`);
    if (cache?.data) {
      return cache.data;
    }
    return [];
  } catch (error) {
    console.error('Error obteniendo inventario de van:', error);
    return [];
  }
}

export async function obtenerMetaInventarioVan(vanId) {
  try {
    if (!vanId) return { count: 0, timestamp: null };
    const cache = await localforage.getItem(`inventario_van_${vanId}`);
    return {
      count: Array.isArray(cache?.data) ? cache.data.length : 0,
      timestamp: cache?.timestamp || null,
      vanId: cache?.vanId || vanId,
    };
  } catch {
    return { count: 0, timestamp: null };
  }
}

export async function descontarInventarioVanLocal(vanId, items = []) {
  if (!vanId || !Array.isArray(items) || items.length === 0) return [];

  const cacheKey = `inventario_van_${vanId}`;
  const cache = await localforage.getItem(cacheKey);
  const data = Array.isArray(cache?.data) ? cache.data : [];
  if (data.length === 0) return [];

  const qtyByProduct = new Map();
  for (const item of items) {
    const id = item.producto_id ?? item.productos?.id;
    if (!id) continue;
    qtyByProduct.set(id, (qtyByProduct.get(id) || 0) + Number(item.cantidad || 0));
  }

  const next = data
    .map((row) => {
      const id = row.producto_id ?? row.productos?.id;
      const sold = qtyByProduct.get(id) || 0;
      if (!sold) return row;
      return {
        ...row,
        cantidad: Math.max(0, Number(row.cantidad || 0) - sold),
      };
    })
    .filter((row) => Number(row.cantidad || 0) > 0);

  await localforage.setItem(cacheKey, {
    ...cache,
    data: next,
    timestamp: new Date().toISOString(),
    vanId,
  });
  await guardarTopProductos(vanId, next.slice(0, 50));
  return next;
}

export async function guardarTopProductos(vanId, productos) {
  try {
    await localforage.setItem(`top_productos_${vanId}`, {
      data: productos,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error guardando top productos:', error);
  }
}

export async function obtenerTopProductos(vanId) {
  try {
    const cache = await localforage.getItem(`top_productos_${vanId}`);
    return cache?.data || [];
  } catch (error) {
    console.error('Error obteniendo top productos:', error);
    return [];
  }
}

// ==================== BACKUP LOCAL DE BD ====================

/**
 * Guarda un snapshot de los datos críticos localmente
 * Se llama 2 veces al día (al iniciar sesión y a las 8pm)
 */
export async function guardarBackupLocal(datos) {
  try {
    const backup = {
      timestamp: new Date().toISOString(),
      version: '1.0',
      clientes: datos.clientes || [],
      inventario: datos.inventario || [],
      ventas_recientes: datos.ventas_recientes || [],
    };
    await localforage.setItem('backup_local', backup);

    // Guardar también historial de últimos 3 backups
    const historial = await localforage.getItem('backup_historial') || [];
    historial.unshift({ timestamp: backup.timestamp, registros: {
      clientes: backup.clientes.length,
      inventario: backup.inventario.length,
      ventas: backup.ventas_recientes.length,
    }});
    // Solo guardar los últimos 3
    await localforage.setItem('backup_historial', historial.slice(0, 3));
    return true;
  } catch (error) {
    console.error('Error guardando backup local:', error);
    return false;
  }
}

export async function obtenerBackupLocal() {
  try {
    return await localforage.getItem('backup_local') || null;
  } catch {
    return null;
  }
}

export async function obtenerHistorialBackups() {
  try {
    return await localforage.getItem('backup_historial') || [];
  } catch {
    return [];
  }
}

export async function obtenerFechaUltimoBackup() {
  try {
    const backup = await localforage.getItem('backup_local');
    return backup?.timestamp || null;
  } catch {
    return null;
  }
}

// ==================== PAGOS PENDIENTES OFFLINE ====================

/**
 * Guarda un pago en la cola offline cuando no hay conexión.
 * Se sincronizará automáticamente cuando vuelva la conexión.
 */
export async function guardarPagoOffline(pago) {
  try {
    const pagosPendientes = await obtenerPagosPendientes();
    const nuevoPago = normalizeOfflinePayment({
      ...pago,
      _offline_timestamp: new Date().toISOString(),
      _sincronizada: false,
    }, createQueueId);
    pagosPendientes.push(nuevoPago);
    await localforage.setItem('pagos_pendientes', pagosPendientes);
    return nuevoPago;
  } catch (error) {
    console.error('Error guardando pago offline:', error);
    throw error;
  }
}

export async function obtenerPagosPendientes() {
  try {
    const pagos = await localforage.getItem('pagos_pendientes');
    return pagos || [];
  } catch (error) {
    console.error('Error obteniendo pagos pendientes:', error);
    return [];
  }
}

export async function marcarPagoSincronizado(offlineId) {
  try {
    const pagos = await obtenerPagosPendientes();
    const pagosActualizados = pagos.filter(p => p._offline_id !== offlineId);
    await localforage.setItem('pagos_pendientes', pagosActualizados);
    return true;
  } catch (error) {
    console.error('Error marcando pago sincronizado:', error);
    return false;
  }
}

export async function marcarPagosSincronizados(offlineIds) {
  try {
    const ids = new Set(offlineIds || []);
    const pagos = await obtenerPagosPendientes();
    await localforage.setItem('pagos_pendientes', pagos.filter((p) => !ids.has(p._offline_id)));
    return true;
  } catch (error) {
    console.error('Error marcando lote de pagos sincronizado:', error);
    return false;
  }
}

// ==================== RECIBOS PENDIENTES (venta offline) ====================
// A sale made offline can't send its SMS/email receipt at the moment of sale
// (no network for the SMS/email provider). Instead of silently dropping it,
// queue it here so the UI can remind the cashier to send it once the
// connection is back and let them pick SMS/email the same way they would
// for a normal sale.

/**
 * Guarda un recibo pendiente de envío cuando la venta se hizo offline.
 */
export async function guardarReciboPendiente(recibo) {
  try {
    const recibosPendientes = await obtenerRecibosPendientes();
    const nuevoRecibo = {
      _offline_id: createQueueId(),
      _offline_timestamp: new Date().toISOString(),
      ...recibo,
    };
    recibosPendientes.push(nuevoRecibo);
    await localforage.setItem('recibos_pendientes', recibosPendientes);
    return nuevoRecibo;
  } catch (error) {
    console.error('Error guardando recibo pendiente:', error);
    throw error;
  }
}

export async function obtenerRecibosPendientes() {
  try {
    const recibos = await localforage.getItem('recibos_pendientes');
    return recibos || [];
  } catch (error) {
    console.error('Error obteniendo recibos pendientes:', error);
    return [];
  }
}

export async function eliminarReciboPendiente(offlineId) {
  try {
    const recibos = await obtenerRecibosPendientes();
    const restantes = recibos.filter(r => r._offline_id !== offlineId);
    await localforage.setItem('recibos_pendientes', restantes);
    return true;
  } catch (error) {
    console.error('Error eliminando recibo pendiente:', error);
    return false;
  }
}

// ==================== EXPORT CSV ====================

/**
 * Descarga los clientes cacheados como CSV
 */
export async function exportarClientesCSV() {
  const clientes = await obtenerClientesCache();
  if (!clientes.length) throw new Error('No hay clientes en caché para exportar');

  const headers = ['ID', 'Nombre', 'Negocio', 'Teléfono', 'Email', 'Dirección', 'Balance'];
  const rows = clientes.map(c => [
    c.id ?? '',
    `"${(c.nombre ?? '').replace(/"/g, '""')}"`,
    `"${(c.negocio ?? '').replace(/"/g, '""')}"`,
    c.telefono ?? '',
    c.email ?? '',
    `"${(c.direccion ?? '').replace(/"/g, '""')}"`,
    Number(c.balance ?? 0).toFixed(2),
  ]);

  const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `clientes_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Descarga el inventario cacheado de una van como CSV
 */
export async function exportarInventarioCSV(vanId) {
  const inventario = await obtenerInventarioVan(vanId);
  if (!inventario.length) throw new Error('No hay inventario en caché para exportar');

  const headers = ['Código', 'Nombre', 'Marca', 'Cantidad', 'Precio'];
  const rows = inventario.map(i => {
    const p = i.productos || {};
    return [
      p.codigo ?? '',
      `"${(p.nombre ?? '').replace(/"/g, '""')}"`,
      `"${(p.marca ?? '').replace(/"/g, '""')}"`,
      i.cantidad ?? 0,
      Number(p.precio ?? 0).toFixed(2),
    ];
  });

  const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `inventario_van${vanId}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Exporta las deudas pendientes de clientes como CSV
 */
export async function exportarDeudasCSV() {
  // Usar clientes con balance para obtener deuda total por cliente
  const clientes = await obtenerClientesCache();
  const conDeuda = clientes.filter(c => Number(c.balance || 0) > 0);
  if (!conDeuda.length) throw new Error('No hay clientes con deuda en caché');

  const headers = ['ID', 'Nombre', 'Negocio', 'Teléfono', 'Balance (Deuda)'];
  const rows = conDeuda.map(c => [
    c.id ?? '',
    `"${(c.nombre ?? '').replace(/"/g, '""')}"`,
    `"${(c.negocio ?? '').replace(/"/g, '""')}"`,
    c.telefono ?? '',
    Number(c.balance ?? 0).toFixed(2),
  ]);

  const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `deudas_clientes_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Descarga el backup completo como JSON
 * Incluye: clientes, inventario, ventas recientes, ventas con deuda
 */
export async function exportarBackupJSON() {
  const backup = await obtenerBackupLocal();
  if (!backup) throw new Error('No hay backup local disponible');

  const json = JSON.stringify(backup, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `backup_tools4care_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

// ==================== LIMPIEZA ====================

export async function limpiarDatosOffline() {
  try {
    await localforage.clear();
    return true;
  } catch (error) {
    console.error('Error limpiando datos offline:', error);
    return false;
  }
}
