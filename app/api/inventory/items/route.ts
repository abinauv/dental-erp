import { NextRequest, NextResponse } from 'next/server'
import { requireAuthAndRole } from '@/lib/api-helpers'
import { prisma } from '@/lib/prisma'
import { InventoryItemType } from '@/lib/generated/prisma/enums'
import { logger } from '@/lib/logger'
import { translateError } from '@/lib/i18n/api-messages'
import { listLimit } from '@/lib/list-limit'

// GET - Fetch all inventory items with filters
export async function GET(request: NextRequest) {
  const { error, hospitalId } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const searchParams = request.nextUrl.searchParams
    const search = searchParams.get('search') || ''
    const categoryId = searchParams.get('category') || ''
    const itemType = searchParams.get('type') || ''
    const status = searchParams.get('status') || 'all'
    const lowStock = searchParams.get('lowStock') === 'true'
    const page = parseInt(searchParams.get('page') || '1')
    const limit = listLimit(searchParams, 50)
    const skip = (page - 1) * limit

    // Build where clause
    const where: any = {
      hospitalId,
      isActive: status === 'all' ? undefined : status === 'active',
    }

    // Add search filter
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { sku: { contains: search } },
        { description: { contains: search } },
      ]
    }

    // Add category filter
    if (categoryId) {
      where.categoryId = categoryId
    }

    // Add item type filter. The inventory page has always rendered this
    // control, but the route never read the parameter, so it did nothing.
    if (itemType && itemType in InventoryItemType) {
      where.itemType = itemType as InventoryItemType
    }

    // Fetch items with related data
    let items = await prisma.inventoryItem.findMany({
      where,
      include: {
        category: {
          select: {
            id: true,
            name: true,
          },
        },
        supplierItems: {
          include: {
            supplier: {
              select: {
                id: true,
                name: true,
                phone: true,
              },
            },
          },
          take: 1,
          orderBy: {
            supplierPrice: 'asc',
          },
        },
      },
      orderBy: {
        name: 'asc',
      },
    })

    // Transform data to include stock status
    let itemsWithStatus = items.map((item) => {
      let stockStatus = 'sufficient'
      if (item.currentStock <= 0) {
        stockStatus = 'out_of_stock'
      } else if (item.currentStock <= item.minimumStock) {
        stockStatus = 'low_stock'
      } else if (item.currentStock <= item.reorderLevel) {
        stockStatus = 'reorder'
      }

      return {
        ...item,
        stockStatus,
        categoryName: item.category?.name || null,
        supplierName: item.supplierItems[0]?.supplier.name || null,
        supplierItems: undefined, // Remove nested data
      }
    })

    // Apply low stock filter in memory (Prisma doesn't support field-to-field comparison in where clause)
    if (lowStock) {
      itemsWithStatus = itemsWithStatus.filter(
        (item) => item.stockStatus === 'low_stock' || item.stockStatus === 'out_of_stock'
      )
    }

    // Calculate total after filtering
    const total = itemsWithStatus.length

    // Apply pagination manually
    const paginatedItems = itemsWithStatus.slice(skip, skip + limit)

    return NextResponse.json({
      success: true,
      data: paginatedItems,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    })
  } catch (error: any) {
    logger.error({ err: error }, 'Error fetching inventory items:')
    return NextResponse.json(
      { error: await translateError('Failed to fetch inventory items') },
      { status: 500 }
    )
  }
}

// POST - Create new inventory item
export async function POST(request: NextRequest) {
  const { error, hospitalId, session } = await requireAuthAndRole(['ADMIN'])
  if (error || !hospitalId) {
    return (
      error || NextResponse.json({ error: await translateError('Unauthorized') }, { status: 401 })
    )
  }

  try {
    const body = await request.json()
    const {
      sku,
      name,
      categoryId,
      description,
      unit,
      currentStock = 0,
      minimumStock = 0,
      reorderLevel = 0,
      maximumStock,
      purchasePrice,
      sellingPrice,
      manufacturer,
      batchTracking = false,
      expiryTracking = false,
      storageLocation,
      storageConditions,
      isActive = true,
      // The new-item form has always sent these; until the model had them
      // they were silently discarded on every create.
      itemType,
      preferredSupplierId,
      hsnCode,
      taxPercentage,
      imageUrl,
      notes,
    } = body

    // Validation
    if (!sku || !name || !unit || purchasePrice === undefined) {
      return NextResponse.json(
        { error: await translateError('Missing required fields: sku, name, unit, purchasePrice') },
        { status: 400 }
      )
    }

    // Check if SKU already exists
    const existing = await prisma.inventoryItem.findUnique({
      where: { hospitalId_sku: { hospitalId, sku } },
    })

    if (existing) {
      return NextResponse.json(
        { error: await translateError('SKU already exists') },
        { status: 409 }
      )
    }

    // The category and the supplier, if named, are this clinic's own
    const [category, supplier] = await Promise.all([
      categoryId
        ? prisma.inventoryCategory.findFirst({
            where: { id: String(categoryId), hospitalId },
            select: { id: true },
          })
        : null,
      preferredSupplierId
        ? prisma.supplier.findFirst({
            where: { id: String(preferredSupplierId), hospitalId },
            select: { id: true },
          })
        : null,
    ])
    if (categoryId && !category) {
      return NextResponse.json(
        { error: await translateError('Category not found') },
        { status: 404 }
      )
    }
    if (preferredSupplierId && !supplier) {
      return NextResponse.json(
        { error: await translateError('Supplier not found') },
        { status: 404 }
      )
    }

    // Create inventory item
    const item = await prisma.inventoryItem.create({
      data: {
        hospitalId,
        sku,
        name,
        categoryId: categoryId || null,
        description: description || null,
        unit,
        currentStock,
        minimumStock,
        reorderLevel,
        maximumStock: maximumStock || null,
        purchasePrice,
        sellingPrice: sellingPrice || null,
        manufacturer: manufacturer || null,
        batchTracking,
        expiryTracking,
        storageLocation: storageLocation || null,
        storageConditions: storageConditions || null,
        isActive,
        ...(itemType && itemType in InventoryItemType
          ? { itemType: itemType as InventoryItemType }
          : {}),
        preferredSupplierId: preferredSupplierId || null,
        hsnCode: hsnCode || null,
        taxPercentage: taxPercentage ?? null,
        imageUrl: imageUrl || null,
        notes: notes || null,
      },
    })

    // If opening stock > 0, create a stock transaction
    if (currentStock > 0) {
      await prisma.stockTransaction.create({
        data: {
          hospitalId,
          itemId: item.id,
          type: 'ADJUSTMENT_IN',
          quantity: currentStock,
          previousStock: 0,
          newStock: currentStock,
          unitPrice: purchasePrice,
          totalPrice: currentStock * purchasePrice,
          notes: 'Opening stock entry',
          performedBy: session?.user?.id || null,
        },
      })
    }

    return NextResponse.json(
      {
        success: true,
        data: item,
        message: 'Inventory item created successfully',
      },
      { status: 201 }
    )
  } catch (error: any) {
    logger.error({ err: error }, 'Error creating inventory item:')
    return NextResponse.json(
      { error: await translateError('Failed to create inventory item') },
      { status: 500 }
    )
  }
}
