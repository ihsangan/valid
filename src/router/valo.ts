import { hitCoda, Result } from '../utils'

export default async function valo(id: number): Promise<Result> {
  const body = `voucherPricePoint.id=973634&voucherPricePoint.price=56000&voucherPricePoint.variablePrice=0&user.userId=${id}&voucherTypeName=VALORANT&voucherTypeId=109&gvtId=139&shopLang=id_ID`
  const data = await hitCoda(body) as any
  const nama = data?.success === true ? data?.confirmationFields?.username : ''

  if (nama) {
    return { success: true, game: 'VALORANT', id, server: 'Indonesia', name: nama }
  }

  if (data?.errorCode === -200 || data?.RESULT_CODE === 605) {
    return { success: true, game: 'VALORANT', id, name: id } as any
  }
  return { success: false, message: 'Not found' }
}
