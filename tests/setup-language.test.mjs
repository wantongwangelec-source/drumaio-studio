import test from 'node:test';import assert from 'node:assert/strict';
import {setupCopy,systemLanguage} from '../desktop/setup-copy.mjs';
test('system language selects a single complete UI language',()=>{
 assert.equal(systemLanguage(['zh-CN'],'en-US'),'zh');assert.equal(systemLanguage(['zh-TW'],'en-US'),'zh');
 assert.equal(systemLanguage(['zh-Hans-CN'],'en-US'),'zh');
 assert.equal(systemLanguage(['en-US'],'zh-CN'),'en');assert.equal(systemLanguage(['ja-JP'],'zh-CN'),'en');assert.equal(systemLanguage([],'zh-HK'),'zh');
 const zh=setupCopy('zh'),en=setupCopy('en');assert.deepEqual(Object.keys(zh),Object.keys(en));
 // BCP-47 Chinese locales (e.g. macOS zh-Hans-CN) must resolve to Chinese copy directly
 assert.deepEqual(setupCopy('zh-Hans-CN'),zh);
 assert.deepEqual(setupCopy('zh-CN'),zh);
 for(const value of Object.values(en))assert.ok(!/[\u3400-\u9fff]/.test(value));
 for(const value of Object.values(zh))assert.ok(/[\u3400-\u9fff]/.test(value));
 assert.ok(!JSON.stringify(zh).includes(' / '));assert.ok(!JSON.stringify(en).includes(' / '));
 // The loading page shows one status strip and one log pane, so these are the only labels it needs.
 for(const k of ['logs','totalProgress','retry','heading','description','launchStatus']){
  assert.ok(k in zh && k in en, `missing setup key ${k}`);
 }
 // Every phase the runtime can report has copy, so the strip never falls back to another phase's text.
 for(const phase of ['starting','preparing','repairing','opening','failed','stopped','timeout','retrying']){
  assert.ok(phase in zh && phase in en, `missing phase copy ${phase}`);
 }
});
