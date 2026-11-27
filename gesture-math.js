// Pure landmark geometry, independent of the camera and rendering.
export const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
const distance = (a, b, aspect) => Math.hypot((a.x-b.x)*aspect, a.y-b.y);
const center = hand => [0,5,9,13,17].reduce((p, i) => ({x:p.x+hand[i].x/5, y:p.y+hand[i].y/5}), {x:0,y:0});

export function measureGesture(hands, aspect = 4/3) {
  if (!Array.isArray(hands) || !hands.length) return null;
  if (hands.length >= 2 && hands[0]?.length >= 21 && hands[1]?.length >= 21) {
    const value = distance(center(hands[0]), center(hands[1]), aspect);
    return value > .06 ? { mode:'two', value } : null;
  }
  const hand = hands[0];
  if (hand?.length < 21) return null;
  // Divide by palm width to prevent moving the whole hand toward the lens
  // from being misread as opening the finger pinch.
  const palmWidth = distance(hand[5], hand[17], aspect);
  if (palmWidth < .025) return null;
  const value = distance(hand[4], hand[8], aspect) / palmWidth;
  return { mode:'one', value:clamp(value, .06, 2.5) };
}

export class GestureZoom {
  constructor() { this.reset(); }
  reset() { this.mode = null; this.base = null; this.candidate = null; this.stable = 0; this.filtered = null; this.lastSeen = 0; }
  update(measurement, currentZoom, now) {
    if (!measurement) {
      if (now - this.lastSeen > 350) this.reset();
      return { zoom:currentZoom, tracking:false, calibrating:false };
    }
    if (this.lastSeen && now - this.lastSeen > 350) this.reset();
    this.lastSeen = now;
    if (this.candidate !== measurement.mode) {
      this.candidate = measurement.mode; this.stable = 0; this.base = null; this.filtered = measurement.value;
    }
    this.filtered += (measurement.value - this.filtered) * .35;
    this.stable++;
    if (this.stable < 6) return { zoom:currentZoom, tracking:true, calibrating:true, mode:measurement.mode };
    if (this.base === null) { this.base = this.filtered; this.baseZoom = currentZoom; this.mode = measurement.mode; }
    const sensitivity = measurement.mode === 'two' ? 1.7 : 1.05;
    const ratio = Math.max(.04, this.filtered) / Math.max(.04, this.base);
    let delta = Math.log(ratio) * sensitivity;
    if (Math.abs(delta) < .025) delta = 0;
    return { zoom:clamp(this.baseZoom + delta, -1.6, 2.5), tracking:true, calibrating:false, mode:measurement.mode };
  }
}
