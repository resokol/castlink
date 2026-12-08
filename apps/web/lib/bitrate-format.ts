/** Keep values internally in decimal kbit/s; format only at UI boundary. */
export function bitrateNumber(kbps:number,locale="ru-RU",megabits=kbps>=1000){
  return (megabits?kbps/1000:kbps).toLocaleString(locale,{minimumFractionDigits:megabits?2:0,maximumFractionDigits:megabits?2:0,useGrouping:!megabits});
}
export function formatBitrate(kbps:number|null|undefined,locale="ru-RU",units={kbps:"кбит/с",mbps:"Мбит/с"}){
  if(typeof kbps!=="number"||!Number.isFinite(kbps)||kbps<0)return "—";
  return bitrateNumber(kbps,locale)+" "+(kbps>=1000?units.mbps:units.kbps);
}
export function formatBitrateRange(low:number,high:number,locale="ru-RU",units={kbps:"кбит/с",mbps:"Мбит/с"}){
  if(low===high)return formatBitrate(low,locale,units);
  if(low>=1000||high<1000){const mega=low>=1000;return bitrateNumber(low,locale,mega)+"–"+bitrateNumber(high,locale,mega)+" "+(mega?units.mbps:units.kbps);}
  return formatBitrate(low,locale,units)+" – "+formatBitrate(high,locale,units);
}
