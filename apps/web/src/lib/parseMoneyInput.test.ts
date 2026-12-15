import { expect, it } from 'vitest'
import { parseMoneyInput } from './parseMoneyInput'

it.each(['1e2', '24.999', '0.009', '-1', '1x', '0x10', '1 2', '4\n5', '1.2,0', '', ' ', '1,', '90071992547409.92'])('blocks invalid money %s', v => expect(parseMoneyInput(v)).toBeNull())
it.each([['0',0],['12,3',1230],['2 010,03',201003],['0.01',1],['90071992547409.91',Number.MAX_SAFE_INTEGER]] as const)('reads exact kopecks %s', (v,n) => expect(parseMoneyInput(v)).toBe(n))
