// public/_routes.json: بيحدد إيه اللي يشغّل Functions. من غيره (مع middleware في الجذر) كل ملف JS/CSS/صورة بيتحسب استدعاء Function (بيستهلك حصة Cloudflare).
// الاختبار ده بيمنع نسيان مسار جديد (مسار Function مش في include = بيتخدم 404/ثابت بدل الدالة).
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = new URL('../../', import.meta.url).pathname;
const cfg = JSON.parse(readFileSync(join(root, 'public/_routes.json'), 'utf8'));
const matches = (pat, path) => (pat.endsWith('/*') ? path === pat.slice(0, -2) || path.startsWith(pat.slice(0, -1)) : pat === path);
const covered = (path) => cfg.include.some((p) => matches(p, path)) && !cfg.exclude.some((p) => matches(p, path));

const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const routesOf = () => walk(join(root, 'functions')).map((p) => relative(join(root, 'functions'), p).split(sep).join('/'))
  .filter((r) => !r.startsWith('_lib/') && !r.startsWith('_middleware')).map((r) => {
    let x = '/' + r.replace(/\.js$/, '');
    x = x.replace(/\/index$/, '') || '/';
    return x.replace(/\/\[\[[^\]]+\]\]$/, '/*').replace(/\/\[[^\]]+\]$/, '/*');
  });

describe('_routes.json', () => {
  it('صالح: version 1 وفي حدود 100 قاعدة', () => { expect(cfg.version).toBe(1); expect(cfg.include.length + cfg.exclude.length).toBeLessThanOrEqual(100); });
  it('كل مسار Function مغطّى (مفيش مسار بيضيع)', () => {
    const missing = routesOf().filter((r) => { const probe = r.endsWith('/*') ? r.slice(0, -1) + 'x' : r; return !covered(probe) || (r.endsWith('/*') && !covered(r.slice(0, -2))); });
    expect(missing).toEqual([]);
  });
  it('الملفات الثابتة (JS/CSS/صور/خطوط/SW) مستبعدة من الـFunctions', () => {
    for (const p of ['/js/app.js', '/js/pages/admin.js', '/css/app.css', '/img/logo.png', '/fonts/a.woff2', '/icons/i.png', '/vendor/leaflet-1.9.4/leaflet.js', '/sw.js', '/index.html', '/manifest.webmanifest', '/favicon.svg']) expect(covered(p), p).toBe(false);
  });
  it('الاستثناء الوحيد تحت /js هو firebase-key.js (Function)', () => { expect(covered('/js/firebase-key.js')).toBe(true); });
});
