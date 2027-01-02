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

interface CodaPricePoint {
  skuId: string
  paymentChannelId: string
  pricePointId: string
  price: number
}

// Cari pasangan skuId + paymentChannelId yang harganya cocok (default ke channel 227 / GoPay).
function pickPricePoint(page: any, price: number, preferChannel = '227'): CodaPricePoint | null {
  let fallback: CodaPricePoint | null = null
  let matched: CodaPricePoint | null = null
  for (const sku of page?.skus ?? []) {
    const prices = sku?.pricing?.paymentChannelPrices ?? {}
    for (const [channelId, entry] of Object.entries(prices)) {
      const point = entry as any
      if (!point?.isEnabled) continue
      const candidate: CodaPricePoint = {
        skuId: String(sku.Id),
        paymentChannelId: channelId,
        pricePointId: String(point.id ?? ''),
        price: Number(point.price)
      }
      if (!fallback) fallback = candidate
      if (Number(point.price) === Number(price)) {
        if (channelId === preferChannel) return candidate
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

// Codashop rate-limits initPayment per IP (~1 sukses per ~2 detik); request beruntun dapat
// RESULT_CODE 10001/605. Ulangi dengan token baru sampai berhasil.
const CODA_TOKEN_ERROR_CODES = [605, 10001, 1112]
const CODA_MAX_ATTEMPTS = 5
const CODA_RETRY_DELAY_MS = 800

function isCodaTokenError(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false
  const body = data as { RESULT_CODE?: unknown; errorCode?: unknown }
  const code = Number(body.RESULT_CODE ?? body.errorCode)
  return CODA_TOKEN_ERROR_CODES.includes(code)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function hitCoda(body: string, productPath?: string, price?: number): Promise<unknown> {
  const attempts = productPath ? CODA_MAX_ATTEMPTS : 1
  let data: unknown = null
  for (let attempt = 0; attempt < attempts; attempt++) {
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
    data = await response.json()
    if (!isCodaTokenError(data)) return data
    if (attempt < attempts - 1) await sleep(CODA_RETRY_DELAY_MS)
  }
  return data
}

// Hoyoverse (Genshin/HSR/ZZZ): store ID menolak UID luar ID (errorCode -216 crossborder),
// jadi pakai store US (locale en-us, productPath /us/..). initPayment ke order-us dulu,
// kalau gagal ulangi body yang sama ke order-sg.
const CODA_GLOBAL_INIT_URLS = [
  'https://order-us.codashop.com/initPayment.action',
  'https://order-sg.codashop.com/initPayment.action'
]

export async function hitCodaGlobal(uid: number | string, zone: string, productPath: string, price = 0.99): Promise<any> {
  let data: any = null
  for (let attempt = 0; attempt < CODA_MAX_ATTEMPTS; attempt++) {
    try {
      const page = await codaPost(`${CODA_SHOP_API}/productPage`, {
        productPath,
        locale: 'en-us',
        whitelabelId: 0
      })
      const point = pickPricePoint(page, price, '1006')
      if (!point) return null
      const tokenData = await codaPost(`${CODA_SHOP_API}/productPage/createOrderToken`, {
        pageLockToken: page.pageLockToken,
        productPath,
        skuId: point.skuId,
        paymentChannelId: Number(point.paymentChannelId),
        whitelabelId: 0
      })
      if (!tokenData?.pricingEngineToken) return null
      const info = page.productInfo ?? {}
      const form = new URLSearchParams({
        n: codaNonce(),
        'order.data.profile': CODA_PROFILE,
        'user.userId': String(uid),
        'user.zoneId': zone,
        'voucherPricePoint.id': point.pricePointId,
        'voucherPricePoint.price': String(point.price),
        'voucherPricePoint.variablePrice': '0',
        lvtId: String(info.id ?? ''),
        voucherTypeId: String(info.voucherTypeId ?? ''),
        voucherTypeName: String(info.voucherTypeName ?? ''),
        gvtId: String(info.gvtId ?? ''),
        pcId: point.paymentChannelId,
        shopLang: 'en_US',
        pricingEngineToken: tokenData.pricingEngineToken
      })
      if (tokenData.dynamicSkuToken) form.set('dynamicSkuToken', tokenData.dynamicSkuToken)
      if (tokenData.pricePointToken) form.set('pricePointDynamicSkuToken', tokenData.pricePointToken)
      const payload = form.toString()
      for (const url of CODA_GLOBAL_INIT_URLS) {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: payload
        })
        data = await response.json()
        if (data?.confirmationFields) return data
      }
      if (data && !isCodaTokenError(data)) return data
    } catch (error) {
      // coba lagi dengan token baru
    }
    if (attempt < CODA_MAX_ATTEMPTS - 1) await sleep(CODA_RETRY_DELAY_MS)
  }
  return data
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
