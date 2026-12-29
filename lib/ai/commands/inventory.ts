/**
 * Inventory commands for the AI assistant: stock lookup, low-stock list, add
 * an item and adjust quantities.
 */

import { prisma } from '@/lib/prisma'

export async function execCheckStock(params: Record<string, string>, hospitalId: string) {
  const items = await prisma.inventoryItem.findMany({
    where: { hospitalId, name: { contains: params.itemName } },
    select: { name: true, currentStock: true, minimumStock: true, reorderLevel: true, unit: true },
  })
  if (items.length === 0)
    return { success: false, message: `No items matching "${params.itemName}".` }

  return {
    success: true,
    items: items.map((i) => ({
      name: i.name,
      stock: `${i.currentStock} ${i.unit}`,
      status:
        i.currentStock <= i.minimumStock
          ? 'Critical'
          : i.currentStock <= i.reorderLevel
            ? 'Low'
            : 'OK',
    })),
  }
}

export async function execLowStock(hospitalId: string) {
  const all = await prisma.inventoryItem.findMany({
    where: { hospitalId, isActive: true },
    select: { name: true, currentStock: true, reorderLevel: true, minimumStock: true, unit: true },
  })
  const low = all.filter((i) => i.currentStock <= i.reorderLevel)
  return {
    success: true,
    count: low.length,
    items: low.map((i) => ({
      name: i.name,
      stock: `${i.currentStock} ${i.unit}`,
      status: i.currentStock <= i.minimumStock ? 'Critical' : 'Low',
      reorderLevel: i.reorderLevel,
    })),
  }
}

export async function execAddInventoryItem(params: Record<string, string>, hospitalId: string) {
  if (!params.name) return { success: false, message: 'Item name is required.' }

  const existing = await prisma.inventoryItem.findFirst({
    where: { hospitalId, name: { contains: params.name } },
  })
  if (existing) {
    return {
      success: false,
      message: `Item "${existing.name}" already exists (SKU: ${existing.sku}).`,
    }
  }

  const count = await prisma.inventoryItem.count({ where: { hospitalId } })
  const sku = params.sku || `ITM-${String(count + 1).padStart(5, '0')}`

  const item = await prisma.inventoryItem.create({
    data: {
      hospitalId,
      sku,
      name: params.name,
      unit: params.unit || 'pcs',
      purchasePrice: params.price ? parseFloat(params.price) : 0,
      currentStock: params.quantity ? parseInt(params.quantity) : 0,
      minimumStock: params.minStock ? parseInt(params.minStock) : 10,
      reorderLevel: params.reorderLevel ? parseInt(params.reorderLevel) : 20,
    },
  })

  return {
    success: true,
    message: `Inventory item "${item.name}" added (SKU: ${item.sku}, Stock: ${item.currentStock} ${item.unit}).`,
  }
}

export async function execUpdateStock(params: Record<string, string>, hospitalId: string) {
  const item = await prisma.inventoryItem.findFirst({
    where: { hospitalId, OR: [{ name: { contains: params.itemName } }, { sku: params.itemName }] },
  })
  if (!item) return { success: false, message: `Item "${params.itemName}" not found.` }

  const qty = parseInt(params.quantity)
  if (isNaN(qty) || qty <= 0)
    return { success: false, message: 'Provide a valid positive quantity.' }

  const type = (params.type || 'add').toLowerCase()
  const previousStock = item.currentStock
  const newStock =
    type === 'remove' || type === 'subtract' ? previousStock - qty : previousStock + qty

  if (newStock < 0)
    return { success: false, message: `Cannot remove ${qty} — only ${previousStock} in stock.` }

  await prisma.inventoryItem.update({
    where: { id: item.id },
    data: { currentStock: newStock },
  })

  await prisma.stockTransaction.create({
    data: {
      hospitalId,
      itemId: item.id,
      type: type === 'remove' || type === 'subtract' ? 'CONSUMPTION' : 'PURCHASE',
      quantity: qty,
      previousStock,
      newStock,
      notes: params.reason || `Stock ${type} via AI chat`,
    },
  })

  return {
    success: true,
    message: `${item.name}: ${previousStock} → ${newStock} ${item.unit} (${type === 'remove' || type === 'subtract' ? 'removed' : 'added'} ${qty}).`,
  }
}

// ---------------------------------------------------------------------------
// 6. LAB ORDERS
// ---------------------------------------------------------------------------
