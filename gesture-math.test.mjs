import test from 'node:test';
import assert from 'node:assert/strict';
import { measureGesture, GestureZoom } from './gesture-math.js';
const hand=(x,scale=1,pinch=.08)=>{
  const p=Array.from({length:21},()=>({x,y:.5,z:0}));
  p[5]={x:x-.06*scale,y:.5};p[17]={x:x+.06*scale,y:.5};
  p[4]={x:x-pinch/2*scale,y:.3};p[8]={x:x+pinch/2*scale,y:.3};return p;
};
const stable=(tracker,measurement,zoom=0,t=0)=>{
  let result;for(let i=0;i<10;i++)result=tracker.update(measurement,zoom,t+i*70);return result;
};
test('two-hand measurement is invariant to swapping the hands',()=>{
  assert.deepEqual(measureGesture([hand(.2),hand(.8)]),measureGesture([hand(.8),hand(.2)]));
});
test('one-hand pinch ignores uniform scale (distance from camera)',()=>{
  assert.ok(Math.abs(measureGesture([hand(.5)]).value-measureGesture([hand(.5,2)]).value)<1e-9);
});
test('opening hands zooms in; closing hands zooms out',()=>{
  const t=new GestureZoom();stable(t,{mode:'two',value:.4});
  const large=stable(t,{mode:'two',value:.8},0,700);assert.ok(large.zoom>.8);
  const small=stable(t,{mode:'two',value:.2},large.zoom,1400);assert.ok(small.zoom<-.8);
});
test('switching to single hand recalibrates without zoom jumps',()=>{
  const t=new GestureZoom();stable(t,{mode:'two',value:.4},.8);
  const first=t.update({mode:'one',value:1.3},.8,800);assert.equal(first.zoom,.8);assert.equal(first.calibrating,true);
  assert.ok(Math.abs(stable(t,{mode:'one',value:1.3},.8,900).zoom-.8)<1e-9);
});
test('tracking loss freezes zoom; reappearance calibrates at current zoom',()=>{
  const t=new GestureZoom();stable(t,{mode:'two',value:.3},.5);
  assert.equal(t.update(null,.5,1200).zoom,.5);assert.equal(stable(t,{mode:'two',value:.9},.5,1400).zoom,.5);
});
test('zoom limits hold for extreme motion and empty frames are safe',()=>{
  assert.equal(measureGesture([]),null);
  const t=new GestureZoom();stable(t,{mode:'one',value:.1},2);
  assert.equal(stable(t,{mode:'one',value:2.5},2,800).zoom,2.5);
  t.reset();stable(t,{mode:'one',value:2.5},-1);
  assert.equal(stable(t,{mode:'one',value:.06},-1,800).zoom,-1.6);
});
