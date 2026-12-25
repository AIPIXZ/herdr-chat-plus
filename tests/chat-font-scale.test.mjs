import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../mods/chat/main.js',import.meta.url),'utf8');
const helpers=source.slice(source.indexOf('const chatScale ='),source.indexOf('const ASK_FIRST ='));
const at=scale=>runInNewContext(`${helpers}\n({fsz,box,menuWidth})`,{shared:()=>scale});

test('boxes around chat text grow with it and never shrink below their design size',()=>{
 for(const [scale,row] of [[null,30],[0.7,30],[1,30],[1.5,45],[2,60]])assert.equal(at(scale).box(30),row);
 assert.equal(at(2).fsz(12.5),25);
});

test('menus widen with the text only as far as the chat has room',()=>{
 assert.equal(at(1).menuWidth(300,900),300);
 assert.equal(at(2).menuWidth(300,900),600);
 assert.equal(at(2).menuWidth(300,500),468);
 assert.equal(at(2).menuWidth(300,200),300);
 assert.equal(at(2).menuWidth(300),300);
});

test('the message bar labels shrink before Send does',()=>{
 const line=start=>source.split('\n').find(l=>l.includes(start));
 assert.match(line('div().id("send")'),/\.flex_none\(\)\.size\(box\(28\)\)/);
 for(const id of ['mode','model']){
  const trigger=line(`.trigger(div().id("${id}")`);
  assert.match(trigger,/\.max_w_full\(\)\.min_w\(0\)/);
  assert.doesNotMatch(trigger,/flex_none/);
 }
 assert.match(source,/h_flex\(\)\.flex_1\(\)\.min_w\(0\)\.gap\(4\)\.items_center\(\)\.justify_end\(\)/);
 for(const menu of ['modeMenu','modelMenu'])assert.match(line(`.child(this.${menu}(term, t))`),/\.child\(div\(\)\.min_w\(0\)/);
 assert.match(source,/min_w\(0\)\.truncate\(\)\.child\(now\?\.label/);
 assert.match(source,/Boolean\(effort\) && \(this\.width \|\| 0\) >= box\(300\)/);
});
