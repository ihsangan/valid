import { hitCoda, Result } from '../utils'

export default async function lad(id: number): Promise<Result> {
  const body = `voucherPricePoint.id=3&voucherPricePoint.price=19000&voucherPricePoint.variablePrice=0&user.userId=${id}&voucherTypeName=INFOLD_GAMES-LOVE_AND_DEEPSPACE&shopLang=id_ID`
  const data = await hitCoda(body, '/id/love-and-deepspace', 19000)
  if (data.confirmationFields.username) {
    return {
      success: true,
      game: 'Love and Deepspace',
      id,
      name: data.confirmationFields.username
    }
  }
  else {
    return {
      success: false,
      message: 'Not found'
    }
  }
}