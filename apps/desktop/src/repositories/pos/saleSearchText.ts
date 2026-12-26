/** «#20261226-0005», «№ 20261226-0005» — той самий номер чека без позначки. Те саме на сервері: saleService.listSales. */
export function saleSearchText(value: unknown): string {
  return String(value ?? '').trim().replace(/^[#№]\s*/u, '')
}
