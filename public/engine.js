// Texas Hold'em engine. Runs on the server for real games and in the browser for practice.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(require('crypto').webcrypto);
  else root.Poker = make(root.crypto);
})(typeof self !== 'undefined' ? self : this, function (crypto) {
  'use strict';

  // ---------- Cards: integer 0..51, rank = (c >> 2) + 2, suit = c & 3 ----------
  const buf = new Uint32Array(1);
  function rand(n) { // unbiased, cryptographic
    const lim = Math.floor(4294967296 / n) * n;
    do crypto.getRandomValues(buf); while (buf[0] >= lim);
    return buf[0] % n;
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  const newDeck = () => shuffle(Array.from({ length: 52 }, (_, i) => i));

  const ONE = ['', '', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
  const many = r => ONE[r] + (r === 6 ? 'es' : 's');

  function evaluate(cards) {
    const n = Array(15).fill(0), suits = [[], [], [], []];
    for (const c of cards) { const r = (c >> 2) + 2; n[r]++; suits[c & 3].push(r); }
    const straight = rs => {
      const s = new Set(rs); if (s.has(14)) s.add(1);
      for (let h = 14; h >= 5; h--) if ([0, 1, 2, 3, 4].every(i => s.has(h - i))) return h;
      return 0;
    };
    const out = (cat, k, name) => {
      let score = cat; for (let i = 0; i < 5; i++) score = score * 15 + (k[i] || 0);
      return { score, name };
    };
    const ranks = []; for (let r = 14; r >= 2; r--) if (n[r]) ranks.push(r);
    const rest = (skip, k) => ranks.filter(r => !skip.includes(r)).slice(0, k);
    const g = ranks.slice().sort((a, b) => n[b] - n[a] || b - a);
    const fl = suits.find(s => s.length >= 5);
    if (fl) { const h = straight(fl); if (h) return out(8, [h], h === 14 ? 'Royal flush' : 'Straight flush, ' + ONE[h] + ' high'); }
    const [a, b] = g;
    if (n[a] === 4) return out(7, [a, ...rest([a], 1)], 'Four ' + many(a));
    if (n[a] === 3 && n[b] >= 2) return out(6, [a, b], 'Full house, ' + many(a) + ' over ' + many(b));
    if (fl) { const f = fl.sort((x, y) => y - x).slice(0, 5); return out(5, f, 'Flush, ' + ONE[f[0]] + ' high'); }
    const st = straight(ranks);
    if (st) return out(4, [st], 'Straight, ' + ONE[st] + ' high');
    if (n[a] === 3) return out(3, [a, ...rest([a], 2)], 'Three ' + many(a));
    if (n[a] === 2 && n[b] === 2) return out(2, [a, b, ...rest([a, b], 1)], 'Two pair, ' + many(a) + ' and ' + many(b));
    if (n[a] === 2) return out(1, [a, ...rest([a], 3)], 'Pair of ' + many(a));
    return out(0, ranks.slice(0, 5), ONE[a] + ' high');
  }

  const MAX = 9;
  const LEVELS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128];
  const int = (v, lo, hi, d) => { v = Math.floor(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  const fail = m => { throw new Error(m); };

  // ---------- Table: pure rules, no timers ----------
  class Table {
    constructor(o = {}) {
      this.players = []; this.gone = []; this.dealerSeat = -1; this.hand = null; this.handNo = 0; this.startedAt = 0;
      this.settings = {}; this.configure(o);
    }
    configure(o) {
      const s = this.settings;
      s.stack = int(o.stack ?? s.stack, 20, 1e6, 1000);
      s.sb = int(o.sb ?? s.sb, 1, 1e5, 10);
      s.timer = int(o.timer ?? s.timer, 0, 300, 0);
      s.levelMins = int(o.levelMins ?? s.levelMins, 0, 120, 0);
    }
    blinds(now = Date.now()) {
      const { sb, levelMins } = this.settings;
      const l = levelMins && this.startedAt ? Math.min(LEVELS.length - 1, Math.floor((now - this.startedAt) / 60000 / levelMins)) : 0;
      return { sb: sb * LEVELS[l], bb: sb * LEVELS[l] * 2, level: l + 1 };
    }
    get live() { return !!this.hand && this.hand.stage !== 'done'; }
    get(id) { return this.players.find(p => p.id === id); }
    add(id, name, bot = false) {
      if (this.players.length >= MAX) fail('This table is full (9 players).');
      let seat = 0; while (this.players.some(p => p.seat === seat)) seat++;
      const p = { id, name, bot, seat, chips: this.settings.stack, bought: this.settings.stack, pending: 0, sitout: false, leaving: false, inHand: false, cards: [], bet: 0, total: 0 };
      this.players.push(p); this.players.sort((a, b) => a.seat - b.seat);
      return p;
    }
    remove(id) {
      const p = this.get(id); if (!p) return;
      if (this.live && p.inHand) {
        p.leaving = true;
        if (!p.folded && !p.allIn) this._foldOut(p);
        if (!this.live) this._sweep();
      } else { p.leaving = true; this._sweep(); }
    }
    _sweep() {
      for (const p of this.players.filter(p => p.leaving)) if (!p.bot) this.gone.push({ name: p.name, net: p.chips + p.pending - p.bought });
      this.players = this.players.filter(p => !p.leaving);
    }
    _foldOut(p) {
      const h = this.hand; p.folded = true; p.last = 'Fold';
      if (h.turn === p.id) return this._advance(p);
      if (h.runout) return this._alive().length === 1 ? this._finish() : undefined;
      const t = this.get(h.turn);
      if (this._alive().length === 1 || !this._needs(t)) this._advance(t);
    }
    rebuy(id) {
      const p = this.get(id) || fail('Player not found.');
      p.bought += this.settings.stack;
      if (this.live && p.inHand) p.pending += this.settings.stack; else p.chips += this.settings.stack;
    }
    ready() { return this.players.filter(p => p.chips + p.pending > 0 && !p.sitout && !p.leaving); }

    // Next player clockwise from a seat who passes a test
    _after(seat, ok) {
      const o = [...this.players.filter(p => p.seat > seat), ...this.players.filter(p => p.seat <= seat)];
      return o.find(ok);
    }
    _alive() { return this.players.filter(p => p.inHand && !p.folded); }

    deal(now = Date.now()) {
      if (this.live) fail('A hand is already being played.');
      this._sweep();
      const set = new Set(this.ready());
      if (set.size < 2) fail('Need at least 2 players with chips.');
      if (!this.startedAt) this.startedAt = now;
      for (const p of this.players) {
        p.chips += p.pending; p.pending = 0;
        Object.assign(p, { inHand: set.has(p), cards: [], bet: 0, total: 0, folded: false, allIn: false, acted: false, actedAt: 0, last: '', shown: false });
      }
      const isIn = p => p.inHand;
      const dealer = this._after(this.dealerSeat, isIn); this.dealerSeat = dealer.seat;
      const { sb, bb } = this.blinds(now);
      const small = set.size === 2 ? dealer : this._after(dealer.seat, isIn);
      const big = this._after(small.seat, isIn);
      const h = this.hand = { deck: newDeck(), board: [], stage: 'preflop', bet: bb, minRaise: bb, sb, bb, turn: null, runout: false, result: null, dealerId: dealer.id, sbId: small.id, bbId: big.id };
      this.handNo++;
      for (let r = 0, p = dealer; r < 2; r++) for (let i = 0; i < set.size; i++) { p = this._after(p.seat, isIn); p.cards.push(h.deck.pop()); }
      this._put(small, sb); this._put(big, bb);
      small.last = 'Small blind'; big.last = 'Big blind';
      this._next(big.seat);
    }
    _put(p, amt) { amt = Math.min(amt, p.chips); p.chips -= amt; p.bet += amt; p.total += amt; if (!p.chips) p.allIn = true; return amt; }
    _rivals(p) { return this._alive().filter(q => q !== p && !q.allIn); }
    _target(p) { // what p has to match
      if (this._rivals(p).length) return this.hand.bet;
      return Math.max(0, ...this._alive().filter(q => q !== p).map(q => q.bet));
    }
    _needs(p) {
      if (!p.inHand || p.folded || p.allIn) return false;
      return p.bet < this._target(p) || (!p.acted && this._rivals(p).length > 0);
    }
    options(id) {
      const h = this.hand, p = this.get(id);
      if (!this.live || h.turn !== id) return null;
      const toCall = Math.min(p.chips, Math.max(0, this._target(p) - p.bet)), max = p.bet + p.chips;
      // A short all-in does not reopen raising to someone who already acted
      const open = !p.acted || h.bet - p.actedAt >= h.minRaise;
      const canRaise = open && this._rivals(p).length > 0 && max > h.bet;
      return { toCall, canRaise, minTo: Math.min(max, h.bet + h.minRaise), maxTo: max, bet: h.bet, mine: p.bet, bb: h.bb };
    }
    act(id, type, amount) {
      const h = this.hand, p = this.get(id), o = this.options(id);
      if (!o) fail('It is not your turn.');
      if (type === 'fold') { p.folded = true; p.last = 'Fold'; }
      else if (type === 'check') { if (o.toCall) fail('You cannot check, there is a bet to call.'); p.last = 'Check'; }
      else if (type === 'call') { if (!o.toCall) fail('There is nothing to call.'); this._put(p, o.toCall); p.last = p.allIn ? 'All in' : 'Call'; }
      else if (type === 'raise') {
        if (!o.canRaise) fail('You cannot raise here.');
        const to = Math.floor(Number(amount));
        if (!Number.isFinite(to) || to < o.minTo || to > o.maxTo) fail('Raise must be between ' + o.minTo + ' and ' + o.maxTo + '.');
        const by = to - h.bet, first = h.bet === 0;
        this._put(p, to - p.bet);
        if (by >= h.minRaise) { h.minRaise = by; for (const q of this.players) if (q !== p) q.acted = false; }
        h.bet = to; p.last = p.allIn ? 'All in' : first ? 'Bet' : 'Raise';
      } else fail('Unknown action.');
      p.acted = true; p.actedAt = h.bet;
      this._advance(p);
    }
    _advance(p) { if (this._alive().length === 1) return this._finish(); this._next(p.seat); }
    _next(seat) {
      const p = this._after(seat, q => this._needs(q));
      if (p) { this.hand.turn = p.id; return; }
      // Betting round is over
      const h = this.hand; h.turn = null;
      if (this._alive().filter(q => !q.allIn).length <= 1) { h.runout = true; return; } // driver calls step()
      this.step();
    }
    step() { // deal the next street, or go to showdown
      const h = this.hand; if (!this.live) return;
      if (h.stage === 'river') return this._finish();
      for (const p of this.players) { p.bet = 0; p.acted = false; p.actedAt = 0; if (!p.folded && !p.allIn) p.last = ''; }
      h.bet = 0; h.minRaise = h.bb;
      h.deck.pop(); // burn
      const n = h.stage === 'preflop' ? 3 : 1;
      for (let i = 0; i < n; i++) h.board.push(h.deck.pop());
      h.stage = { preflop: 'flop', flop: 'turn', turn: 'river' }[h.stage];
      if (!h.runout) this._next(this.dealerSeat);
    }
    pots() {
      const inn = this.players.filter(p => p.inHand), alive = this._alive(), out = [];
      let prev = 0, sum = 0;
      for (const l of [...new Set(alive.map(p => p.total))].filter(Boolean).sort((a, b) => a - b)) {
        const amount = inn.reduce((s, p) => s + Math.min(p.total, l) - Math.min(p.total, prev), 0);
        out.push({ amount, ids: alive.filter(p => p.total >= l).map(p => p.id) }); sum += amount; prev = l;
      }
      const all = inn.reduce((s, p) => s + p.total, 0);
      if (out.length) out[out.length - 1].amount += all - sum; // chips from folded players
      return out;
    }
    _finish() {
      const h = this.hand, alive = this._alive();
      const top = this.players.filter(p => p.inHand).sort((a, b) => b.total - a.total);
      const extra = top[0].total - (top[1] ? top[1].total : 0);
      if (extra > 0 && !top[0].folded) { top[0].total -= extra; top[0].chips += extra; } // uncalled bet goes back
      const contested = alive.length > 1, won = new Map(), hands = new Map();
      if (contested) for (const p of alive) { p.shown = true; hands.set(p.id, evaluate([...p.cards, ...h.board])); }
      const pots = this.pots();
      for (const pot of pots) {
        const el = alive.filter(p => pot.ids.includes(p.id));
        const best = contested ? Math.max(...el.map(p => hands.get(p.id).score)) : 0;
        const w = contested ? el.filter(p => hands.get(p.id).score === best) : el;
        w.sort((a, b) => ((a.seat - this.dealerSeat - 1 + MAX) % MAX) - ((b.seat - this.dealerSeat - 1 + MAX) % MAX));
        const share = Math.floor(pot.amount / w.length); let odd = pot.amount - share * w.length;
        for (const p of w) { const x = share + (odd-- > 0 ? 1 : 0); p.chips += x; won.set(p.id, (won.get(p.id) || 0) + x); }
      }
      h.result = { pot: pots.reduce((s, p) => s + p.amount, 0), contested, winners: [...won].map(([id, amount]) => ({ id, name: this.get(id).name, amount, hand: hands.get(id)?.name || '' })) };
      h.names = Object.fromEntries([...hands].map(([id, e]) => [id, e.name]));
      h.stage = 'done'; h.turn = null; h.runout = false;
      for (const p of this.players) p.bet = 0;
    }
    show(id) {
      const p = this.get(id);
      if (this.live || !p || !p.cards.length) fail('You can show your cards after the hand ends.');
      p.shown = true;
    }

    // What one person is allowed to see. Hidden cards never leave this function.
    view(id) {
      const h = this.hand, me = this.get(id), b = this.live ? { ...this.blinds(), sb: h.sb, bb: h.bb } : this.blinds();
      const reveal = p => p.shown || (h && h.runout && !p.folded);
      return {
        settings: { ...this.settings }, blinds: b, handNo: this.handNo, ready: this.ready().length, gone: this.gone,
        hand: h && { stage: h.stage, board: h.board, turn: h.turn, runout: h.runout, result: h.result, names: h.names || {}, dealer: h.dealerId, pots: this.live ? this.pots().map(p => p.amount) : [], pot: this.players.reduce((s, p) => s + (p.inHand ? p.total : 0), 0) },
        players: this.players.map(p => ({ id: p.id, name: p.name, bot: p.bot, chips: p.chips, pending: p.pending, bet: p.bet, inHand: p.inHand, folded: !!p.folded, allIn: !!p.allIn, last: p.last || '', sitout: p.sitout, leaving: p.leaving, net: p.chips + p.pending + (this.live ? p.total : 0) - p.bought, cards: p.inHand && reveal(p) ? p.cards : null })),
        me: me ? { id, cards: me.inHand ? me.cards : [], shown: !!me.shown, best: me.inHand && me.cards.length ? evaluate([...me.cards, ...h.board]).name : '', options: this.options(id) } : null,
      };
    }
  }

  // ---------- Bot: estimates its winning chance by dealing out random hands ----------
  function botMove(t, id) {
    const o = t.options(id), p = t.get(id), h = t.hand, rivals = Math.max(1, t._alive().length - 1);
    const pool = Array.from({ length: 52 }, (_, i) => i).filter(c => !p.cards.includes(c) && !h.board.includes(c));
    let win = 0; const N = 200;
    for (let k = 0; k < N; k++) {
      const need = 5 - h.board.length + rivals * 2;
      for (let i = 0; i < need; i++) { const j = i + Math.floor(Math.random() * (pool.length - i)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      const board = [...h.board, ...pool.slice(rivals * 2, need)], mine = evaluate([...p.cards, ...board]).score;
      let ok = 1;
      for (let r = 0; r < rivals && ok; r++) { const s = evaluate([pool[r * 2], pool[r * 2 + 1], ...board]).score; if (s > mine) ok = 0; else if (s === mine) ok = .5; }
      win += ok;
    }
    const e = win / N, fair = 1 / (rivals + 1), pot = t.players.reduce((s, q) => s + (q.inHand ? q.total : 0), 0), r = Math.random();
    const size = f => Math.max(o.minTo, Math.min(o.maxTo, Math.round((o.bet + pot * f) / h.sb) * h.sb));
    const calm = o.bet < h.bb * 6 || e > .75;
    if (o.canRaise && calm && ((e > fair * 1.5 && r < .6) || (!o.toCall && r < .07))) return ['raise', size(e > .75 ? .9 : .5)];
    if (!o.toCall) return ['check'];
    const odds = o.toCall / (pot + o.toCall);
    return e > odds + (o.toCall > p.chips * .4 ? .12 : .02) || (o.toCall <= h.bb && r < .4) ? ['call'] : ['fold'];
  }

  // ---------- Room: a table plus host, timers and bots ----------
  const BOTS = ['Asha', 'Kabir', 'Meera', 'Rohan', 'Tara', 'Dev', 'Nila', 'Arjun', 'Zoya'];
  const cleanName = s => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 14) || 'Player';
  class Room {
    constructor(opts, onchange) { this.table = new Table(opts); this.onchange = onchange; this.host = null; this.online = new Set(); this.deadline = 0; this.n = 0; }
    join(id, name) {
      name = cleanName(name); let v = name, i = 2;
      while (this.table.players.some(p => p.name === v)) v = name.slice(0, 11) + ' ' + i++;
      this.table.add(id, v); if (!this.host) this.host = id; this.changed();
    }
    command(id, m) {
      const t = this.table, p = t.get(id); if (!p) fail('You are not at this table.');
      const hostOnly = () => { if (this.host !== id) fail('Only the host can do that.'); };
      switch (m.type) {
        case 'deal':
          for (const b of t.players) if (b.bot && !b.chips && !t.live) t.rebuy(b.id);
          t.deal(); break;
        case 'fold': case 'check': case 'call': case 'raise': t.act(id, m.type, m.amount); break;
        case 'show': t.show(id); break;
        case 'sitout': p.sitout = !!m.on; break;
        case 'leave': this.drop(id); break;
        case 'settings': hostOnly(); t.configure(m.settings || {}); break;
        case 'bot': { hostOnly(); const nm = BOTS.find(b => !t.players.some(q => q.name === b)); t.add('bot' + (++this.n), nm, true); break; }
        case 'rebuy': hostOnly(); t.rebuy(m.id); break;
        case 'kick': hostOnly(); if (m.id === id) fail('Use Leave table instead.'); this.drop(m.id); break;
        case 'nudge': { hostOnly(); const o = t.hand && t.options(t.hand.turn); if (!o || t.hand.turn !== m.id) fail('It is no longer their turn.'); t.act(m.id, o.toCall ? 'fold' : 'check'); break; }
        default: fail('Unknown command.');
      }
      this.changed();
    }
    drop(id) {
      this.table.remove(id);
      if (this.host === id) this.host = (this.table.players.find(p => !p.bot && !p.leaving) || {}).id || null;
    }
    changed() {
      clearTimeout(this.tm); this.deadline = 0;
      const t = this.table, h = t.hand, later = (ms, f) => { this.tm = setTimeout(() => { try { f(); } catch (e) { console.error(e); } this.changed(); }, ms); };
      if (t.live) {
        const p = t.get(h.turn);
        if (h.runout) later(h.stage === 'river' ? 1800 : 1500, () => t.step());
        else if (p && p.bot) later(900 + Math.random() * 1100, () => t.act(p.id, ...botMove(t, p.id)));
        else if (p && t.settings.timer) {
          if (this.turnKey !== t.handNo + h.stage + p.id + h.bet) { this.turnKey = t.handNo + h.stage + p.id + h.bet; this.until = Date.now() + t.settings.timer * 1000; }
          this.deadline = this.until;
          later(Math.max(0, this.until - Date.now()) + 500, () => t.act(p.id, t.options(p.id).toCall ? 'fold' : 'check'));
        }
      } else t._sweep();
      this.onchange();
    }
    view(id) {
      const v = this.table.view(id); v.host = this.host; v.left = this.deadline ? Math.max(0, this.deadline - Date.now()) : 0;
      for (const p of v.players) p.online = p.bot || this.online.has(p.id);
      return v;
    }
    close() { clearTimeout(this.tm); }
  }
  return { evaluate, Table, Room, botMove };
});
