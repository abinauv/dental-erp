import { readFileSync } from 'node:fs'
import { join } from 'node:path'

type Field = { name: string; type: string; list: boolean }

export function schemaText(): string {
  const file = join(process.cwd(), 'prisma/schema.prisma')
  return readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
}

/** The models of prisma/schema.prisma with their fields, and the enums. */
function readSchema() {
  const text = schemaText()
  const models = new Map<string, Field[]>()
  const enums = new Map<string, string>()
  for (const [, kind, name, body] of text.matchAll(/^(model|enum) (\w+) \{\n([\s\S]*?)^\}/gm)) {
    if (kind === 'enum') enums.set(name, /^ {2}(\w+)/m.exec(body)![1])
    else {
      const fields = [...body.matchAll(/^ {2}(\w+) +(\w+)(\[\])?/gm)]
      models.set(
        name,
        fields.map(([, field, type, list]) => ({ name: field, type, list: !!list }))
      )
    }
  }
  return { models, enums }
}

/**
 * A database in which every table has one row, and every text says which field it
 * is: Patient.firstName. It answers by `select`, `include` and `omit`, as Prisma
 * does, so an answer holds what the code asked for and nothing else. `fixed` are
 * values a model has whatever is asked.
 */
export function standIn(
  Decimal: new (value: number) => unknown,
  fixed: () => Record<string, Record<string, unknown>> = () => ({})
): any {
  const { models, enums } = readSchema()

  const value = (model: string, { name, type }: Field): unknown => {
    if (type === 'String') return `${model}.${name}`
    if (type === 'Boolean') return true
    if (type === 'Int' || type === 'Float' || type === 'BigInt') return 1
    if (type === 'Decimal') return new Decimal(1)
    if (type === 'DateTime') return new Date('2027-01-04T10:00:00Z')
    if (type === 'Json') return { text: `${model}.${name}` }
    return enums.get(type) ?? null
  }

  const row = (model: string, args: any = {}): Record<string, unknown> => {
    const own = fixed()[model] ?? {}
    const result: Record<string, unknown> = {}
    for (const field of models.get(model)!) {
      const wanted = args?.select ? args.select[field.name] : args?.include?.[field.name]
      if (models.has(field.type)) {
        if (!wanted) continue
        const related = row(field.type, wanted === true ? {} : wanted)
        result[field.name] = field.list ? [related] : related
      } else if (args?.select ? wanted : !args?.omit?.[field.name]) {
        result[field.name] = field.name in own ? own[field.name] : value(model, field)
      }
    }
    const counted = args?.select?._count ?? args?.include?._count
    if (counted) {
      const names = counted === true ? [] : Object.keys(counted.select ?? {})
      result._count = Object.fromEntries(names.map((name) => [name, 1]))
    }
    return result
  }

  const table = (model: string) =>
    new Proxy(
      {},
      {
        get: (_, method: string) => async (args: any) => {
          if (method === 'findMany') return [row(model, args)]
          if (method === 'count') return 1
          if (method === 'groupBy') return []
          if (method === 'aggregate') return { _sum: {}, _avg: {}, _min: {}, _max: {}, _count: 1 }
          if (/Many$/.test(method)) return { count: 1 }
          return row(model, args)
        },
      }
    )

  const names = new Map([...models.keys()].map((n) => [n[0].toLowerCase() + n.slice(1), n]))
  const client: any = new Proxy(
    {},
    {
      get: (_, name: string) => {
        if (name === 'then') return undefined
        if (name === '$transaction') {
          return async (work: any) =>
            typeof work === 'function' ? work(client) : Promise.all(work)
        }
        if (name.startsWith('$')) return async () => []
        const model = names.get(name)
        return model ? table(model) : undefined
      },
    }
  )
  return client
}
