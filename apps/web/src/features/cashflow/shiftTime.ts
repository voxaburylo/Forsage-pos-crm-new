export const shiftTime = (value: string) => new Date(value).toLocaleString('uk-UA',
  { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
