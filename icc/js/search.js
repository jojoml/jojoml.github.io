// Search over the NeurIPS 2026 Sydney event index reused from Sydney-Wayfinder.html (events.json).
const DAYS = { 5: 'Sat 5 Dec', 6: 'Sun 6 Dec', 7: 'Mon 7 Dec', 8: 'Tue 8 Dec', 9: 'Wed 9 Dec', 10: 'Thu 10 Dec', 11: 'Fri 11 Dec', 12: 'Sat 12 Dec' };
export const dayName = (d) => DAYS[d] || ('Dec ' + d);
// Times as the official calendar writes them: "8:30 a.m." for a start, "9:00 AM" for an end.
export const clock = (t, caps) => {
  const m = /^(\d\d):(\d\d)/.exec(t || '');
  if (!m) return t || '';
  const h = +m[1], x = h % 12 || 12;
  return caps ? `${x}:${m[2]} ${h < 12 ? 'AM' : 'PM'}` : `${x}${m[2] === '00' ? '' : ':' + m[2]} ${h < 12 ? 'a.m.' : 'p.m.'}`;
};
const norm = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

export class Search {
  constructor(events, stops) {
    this.items = []; this.top = []; this.days = []; this.heads = {};
    this.places = Object.entries(stops).map(([key, s], i) => ({
      id: 'p' + i, kind: 'place', title: s.name, room: key, type: 'Place', hint: s.hint || '', hay: norm(s.name + ' | ' + key + ' | ' + (s.hint || '')), stop: key,
    }));
    this.add(events);
  }

  // More of the programme: the sessions come first (events.json), the posters after them (posters.json), same columns.
  add(events) {
    const k = events.keys, n0 = this.items.length, fresh = [];
    events.rows.forEach((r, i) => {
      const e = {}; k.forEach((key, j) => { e[key] = r[j]; });
      e.id = n0 + i; e.kind = e.type === 'Poster' ? 'poster' : 'session';
      e.hay = norm([e.title, e.authors, e.board, e.room, e.session, e.type].join(' | '));
      e.boardKey = norm(e.board).replace('#', '');
      fresh.push(e); this.items.push(e);
    });
    this.days = [...new Set(this.items.map(e => e.day))].sort((a, b) => a - b);
    // posters, talks and workshop contributions belong to a session of the same day: the schedule lists the sessions
    for (const e of fresh) if (!e.session) this.heads[e.day + '|' + e.title] = e;
    for (const e of fresh) if (e.session) { const p = this.heads[e.day + '|' + e.session]; if (p) { (p.kids || (p.kids = [])).push(e); e.parent = p; } }
    this.top = this.items.filter(e => !e.parent);
  }

  // The day's programme in the order it happens (sessions only; what is inside a session is under it).
  schedule(day) {
    return this.top.filter(e => !day || String(e.day) === String(day))
      .sort((a, b) => a.day - b.day || String(a.start).localeCompare(String(b.start)) || String(a.end || '').localeCompare(String(b.end || '')) || a.id - b.id);
  }

  // Date and time in Sydney, where the conference is (or a fixed moment for testing: "2026-12-08T10:20").
  static now(fixed) {
    const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(fixed || '');
    if (m) return { y: +m[1], mo: +m[2], day: +m[3], hm: m[4] + ':' + m[5] };
    const p = {};
    for (const x of new Intl.DateTimeFormat('en-GB', { timeZone: 'Australia/Sydney', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date())) p[x.type] = x.value;
    return { y: +p.year, mo: +p.month, day: +p.day, hm: (p.hour === '24' ? '00' : p.hour) + ':' + p.minute };
  }

  // 'now' while it is on, 'next' if it starts within the coming hour, 'past' once over (only meaningful on the day itself).
  state(e, now) {
    if (!now || now.y !== 2026 || now.mo !== 12 || now.day !== e.day || !e.start) return '';
    const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
    const t = mins(now.hm), a = mins(e.start), b = e.end ? mins(e.end) : a + 30;
    return t >= b ? 'past' : t >= a ? 'now' : a - t <= 60 ? 'next' : '';
  }

  query(text, { day = '', kind = '', session = null } = {}, limit = 60) {
    const terms = norm(text).split(/\s+/).filter(Boolean).map(t => t.replace(/^#/, ''));
    const pool = [];
    if (session) pool.push(...session.kids);
    else {
      if (kind !== 'Posters' && kind !== 'Sessions') pool.push(...this.places);
      if (kind !== 'Places') pool.push(...this.items);
    }
    const res = [];
    for (const e of pool) {
      if (kind === 'Posters' && e.kind !== 'poster') continue;
      if (kind === 'Sessions' && e.kind !== 'session') continue;
      if (day && e.kind !== 'place' && String(e.day) !== String(day)) continue;
      if (day && e.kind === 'place') continue;
      let score = 0, ok = true;
      for (const t of terms) {
        const at = e.hay.indexOf(t);
        if (at < 0) { ok = false; break; }
        score += at === 0 ? 6 : 1;
        if (e.boardKey && (e.boardKey === t || e.boardKey === 's' + t)) score += 40;
        if (norm(e.title).startsWith(t)) score += 5;
      }
      if (!ok) continue;
      if (e.kind === 'place') score += terms.length ? 3 : 0;
      if (e.kind === 'session') score += 2;
      res.push([score, e]);
    }
    if (!terms.length) res.sort((a, b) => (a[1].kind === 'place' ? 99 : a[1].day) - (b[1].kind === 'place' ? 99 : b[1].day) || String(a[1].start).localeCompare(String(b[1].start)) || String(a[1].board || '').localeCompare(String(b[1].board || ''), undefined, { numeric: true }));
    else res.sort((a, b) => b[0] - a[0] || (a[1].day || 0) - (b[1].day || 0));
    return { total: res.length, list: res.slice(0, limit).map(r => r[1]) };
  }

  when(e) {
    if (e.kind === 'place') return '';
    const t = e.end ? `${clock(e.start)} – ${clock(e.end)}` : clock(e.start);
    return `${dayName(e.day)} · ${t}${e.window ? ' (session window)' : ''}`;
  }
}
