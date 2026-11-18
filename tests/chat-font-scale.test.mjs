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
