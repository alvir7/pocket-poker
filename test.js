// Run with: node test.js
const assert = require('assert');
const { evaluate, Table, botMove } = require('./public/engine.js');
const C = s => s.split(' ').map(x => ('23456789TJQKA'.indexOf(x[0]) << 2) | 'shdc'.indexOf(x[1]));
const nm = s => evaluate(C(s)).name, sc = s => evaluate(C(s)).score;

// Hand ranking
assert.equal(nm('As Ks Qs Js Ts 2d 3c'), 'Royal flush');
assert.equal(nm('As 2s 3s 4s 5s Kd Kc'), 'Straight flush, Five high');
assert.equal(nm('9s 9h 9d 9c 2s 3d 4c'), 'Four Nines');
assert.equal(nm('6s 6h 6d Kc Ks Kd 4c'), 'Full house, Kings over Sixes');
assert.equal(nm('As 2h 3d 4c 5s Kd Kc'), 'Straight, Five high');
assert.equal(nm('2s 2h 5d 5c 9s 9d Ac'), 'Two pair, Nines and Fives');
const order = ['As Kd 9c 7h 5s 3d 2c', 'As Ad 9c 7h 5s 3d 2c', 'As Ad 9c 9h 5s 3d 2c', 'As Ad Ac 9h 5s 3d 2c', '5s 6d 7c 8h 9s Ad Ac', '2s 4s 6s 8s Ts Ad Ac', '2s 2d 2c 3h 3s Ad Kc', '2s 2d 2c 2h 3s Ad Kc', '2s 3s 4s 5s 6s Ad Ac'];
for (let i = 1; i < order.length; i++) assert(sc(order[i]) > sc(order[i - 1]), order[i]);
assert.equal(sc('As Ks Qd Jc Th 2d 3c'), sc('Ad Kc Qd Jc Th 4d 5c')); // tie

// Fixed deck helper: rig cards after dealing
function table(...stacks) { const t = new Table({ sb: 10, stack: 1000 }); stacks.forEach((s, i) => { t.add('p' + i, 'P' + i); t.get('p' + i).chips = s; }); return t; }
const sum = t => t.players.reduce((s, p) => s + p.chips + (t.live ? p.total : 0), 0);
const run = t => { while (t.live && t.hand.runout) t.step(); };

// Side pots: short stack wins main pot, second best wins side pot, uncalled chips return
{
  const t = table(100, 300, 1000); t.deal(); // dealer p0, sb p1, bb p2
  assert.equal(t.hand.turn, 'p0');
  t.get('p0').cards = C('As Ah'); t.get('p1').cards = C('Ks Kh'); t.get('p2').cards = C('Qs Qh');
  t.hand.deck = C('2c 7d 8c 3h 9c 4c Tc 2d').reverse();
  t.act('p0', 'raise', 100); t.act('p1', 'raise', 300); t.act('p2', 'call'); run(t);
  assert.deepEqual(t.players.map(p => p.chips), [300, 400, 700]);
}
// Heads-up: dealer is small blind and acts first, then second after the flop
{
  const t = table(1000, 1000); t.deal();
  assert.equal(t.hand.sbId, t.hand.dealerId); assert.equal(t.hand.turn, t.hand.sbId);
  t.act(t.hand.turn, 'call'); assert.equal(t.hand.turn, t.hand.bbId); // big blind gets the option
  t.act(t.hand.turn, 'check'); assert.equal(t.hand.stage, 'flop'); assert.equal(t.hand.turn, t.hand.bbId);
  assert.throws(() => t.act(t.hand.sbId, 'check'));
  assert.throws(() => t.act(t.hand.turn, 'raise', 5)); assert.throws(() => t.act(t.hand.turn, 'raise', 'NaN'));
}
// A short all-in does not reopen the betting
{
  const t = table(1000, 1000, 130); t.deal();
  t.act('p0', 'raise', 100); t.act('p1', 'call'); t.act('p2', 'raise', 130);
  assert.equal(t.options('p0').canRaise, false); assert.equal(t.options('p0').toCall, 30);
}
// Hidden cards stay hidden
{
  const t = table(1000, 1000, 1000); t.deal();
  assert(t.view('p0').players.every(p => p.cards === null)); assert.equal(t.view(null).me, null);
  assert.equal(t.view('p0').me.cards.length, 2); assert(!JSON.stringify(t.view('p0')).includes('deck'));
}
// Thousands of random hands, with people leaving mid-hand: chips are never created or lost
let hands = 0;
for (let g = 0; g < 1500; g++) {
  const n = 2 + g % 8, t = table(...Array.from({ length: n }, () => 5 + Math.floor(Math.random() * 600)));
  for (let k = 0; k < 12 && t.ready().length > 1; k++) {
    t.deal(); hands++; const total = sum(t); let guard = 0;
    while (t.live) {
      assert(++guard < 500, 'hand never ends');
      if (t.hand.runout) { t.step(); continue; }
      const id = t.hand.turn, o = t.options(id); assert(o, 'nobody to act');
      const r = Math.random();
      if (r < .01) { t.players.filter(p => p.inHand)[Math.floor(Math.random() * 2)].folded || t._foldOut(t.get(id)); }
      else if (r < .03) { const q = t._alive().find(p => p.id !== id && !p.allIn); if (q) t._foldOut(q); }
      else if (g % 50 === 0) t.act(id, ...botMove(t, id));
      else if (r < .15) t.act(id, 'fold');
      else if (r < .4 && o.canRaise) t.act(id, 'raise', o.minTo + Math.floor(Math.random() * Math.random() * (o.maxTo - o.minTo + 1)));
      else t.act(id, o.toCall ? 'call' : 'check');
      assert.equal(sum(t), total, 'chips changed');
    }
    assert.equal(sum(t), total, 'chips changed at end'); assert(t.players.every(p => p.chips >= 0));
  }
}
console.log('All rules tests passed. Random hands played: ' + hands);
