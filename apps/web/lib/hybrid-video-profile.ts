/** Independent guest sender encoding hints. Never change capture constraints. */
export function hybridVideoEncoding(maxBitrate:number,preview:boolean,settings?:{width?:number;height?:number}):RTCRtpEncodingParameters{
  if(!preview)return {maxBitrate};
  const w=settings?.width,h=settings?.height;
  // 640×360 maximum in either orientation, 30 fps, up to 800 kbit/s.
  const scale=w&&h&&w>0&&h>0?Math.max(1,Math.max(w,h)/640,Math.min(w,h)/360):3;
  return {maxBitrate:Math.min(maxBitrate,800_000),maxFramerate:30,scaleResolutionDownBy:scale};
}
