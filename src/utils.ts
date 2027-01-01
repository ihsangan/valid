export const allowedMethod = ['GET', 'HEAD', 'POST']

export function timeNow(): number {
  return Date.now()
}

export async function parseRequest(request: Request): Promise<string> {
  const url = new URL(request.url)
  if (request.method === 'POST') {
    const contentType = request.headers.get('content-type')
    let data: { [key: string]: string | null } = {}
    try {
      if (contentType.includes('application/json')) {
        data = await request.json()
      } else if (contentType.includes('application/x-www-form-urlencoded')) {
        const formData = await request.formData()
        for (const [key, value] of formData.entries()) {
          data[key] = value
        }
      } else {
        return url.href
      }
      for (const key in data) {
        url.searchParams.set(key, data[key])
      }
      return url.href
    } catch (error) {
      return url.href
    }
  }
  return url.href
}

export function getParams(inputUrl: string): Params {
  const url = new URL(inputUrl)
  const urlParams = url.searchParams
  const params: Params = {
    path: url.pathname
  }
  for (const [key, value] of urlParams.entries()) {
    params[key] = value
  }
  return params
}

const CODA_SHOP_API = 'https://shopapi.codashop.com'
const CODA_INIT_URL = 'https://order-sg.codashop.com/initPayment.action'
// Empty buyer profile blob, required by initPayment.action (same value the Codashop web client sends).
const CODA_PROFILE = 'eyJuYW1lIjoiIiwiZGF0ZW9mYmlydGgiOiIiLCJpZF9ubyI6IiJ9'

interface CodaOrderTokens {
  lvtId: string
  dynamicSkuToken?: string
  pricePointDynamicSkuToken?: string
  pricingEngineToken: string
}

async function codaPost(url: string, body: unknown): Promise<any> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  if (!response.ok) throw new Error(`Codashop API error ${response.status}`)
  return await response.json()
}

// Cari pasangan skuId + paymentChannelId yang harganya cocok (default ke channel 227 / GoPay).
function pickPricePoint(page: any, price: number): { skuId: string; paymentChannelId: string } | null {
  let fallback: { skuId: string; paymentChannelId: string } | null = null
  let matched: { skuId: string; paymentChannelId: string } | null = null
  for (const sku of page?.skus ?? []) {
    const prices = sku?.pricing?.paymentChannelPrices ?? {}
    for (const [channelId, entry] of Object.entries(prices)) {
      const point = entry as any
      if (!point?.isEnabled) continue
      const candidate = { skuId: String(sku.Id), paymentChannelId: channelId }
      if (!fallback) fallback = candidate
      if (Number(point.price) === Number(price)) {
        if (channelId === '227') return candidate
        if (!matched) matched = candidate
      }
    }
  }
  return matched ?? fallback
}

export async function getCodaOrderTokens(productPath: string, price: number): Promise<CodaOrderTokens | null> {
  try {
    const page = await codaPost(`${CODA_SHOP_API}/productPage`, {
      productPath,
      locale: 'id-id',
      whitelabelId: 0
    })
    const point = pickPricePoint(page, price)
    if (!point) return null
    const tokenData = await codaPost(`${CODA_SHOP_API}/productPage/createOrderToken`, {
      pageLockToken: page.pageLockToken,
      productPath,
      skuId: point.skuId,
      paymentChannelId: Number(point.paymentChannelId),
      whitelabelId: 0
    })
    if (!tokenData?.pricingEngineToken) return null
    return {
      lvtId: String(page?.productInfo?.id ?? ''),
      dynamicSkuToken: tokenData.dynamicSkuToken || undefined,
      pricePointDynamicSkuToken: tokenData.pricePointToken || undefined,
      pricingEngineToken: tokenData.pricingEngineToken
    }
  } catch (error) {
    return null
  }
}

function codaNonce(): string {
  const now = new Date()
  return `${now.toLocaleDateString()}-${now.getHours()}${String(now.getMinutes()).padStart(2, '0')}`
}

export async function hitCoda(body: string, productPath?: string, price?: number): Promise<unknown> {
  let payload = body
  if (productPath) {
    const tokens = await getCodaOrderTokens(productPath, price ?? 0)
    if (tokens) {
      payload += `&lvtId=${encodeURIComponent(tokens.lvtId)}&n=${encodeURIComponent(codaNonce())}&order.data.profile=${CODA_PROFILE}`
      if (tokens.dynamicSkuToken) {
        payload += `&dynamicSkuToken=${encodeURIComponent(tokens.dynamicSkuToken)}`
      }
      if (tokens.pricePointDynamicSkuToken) {
        payload += `&pricePointDynamicSkuToken=${encodeURIComponent(tokens.pricePointDynamicSkuToken)}`
      }
      payload += `&pricingEngineToken=${encodeURIComponent(tokens.pricingEngineToken)}`
    }
  }
  const response = await fetch(CODA_INIT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: payload
  })
  return await response.json()
}

interface Params{
  path: string
  id?: string
  server?: string
  zone?: string
  decode?: string
}

export interface Result {
  success: boolean
  game?: string
  id?: number | string
  server?: string | number
  name?: string
  country?: string
  message?: string
}
