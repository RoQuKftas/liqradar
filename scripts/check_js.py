#!/usr/bin/env python3
"""Run the JavaScript engine under a real JS runtime (QuickJS) and syntax-check the app.

The work environment has no Node, so this bridges the gap:
  * math.js is evaluated with its `export` keywords removed, then held to tests/cases.json —
    the same 66 conformance cases the browser page runs.
  * every other module is parsed in a function wrapper so syntax errors are caught before deploy
    (the browser page is still the authority for DOM behaviour).
"""
import json
import os
import re
import sys

import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def strip_module(code):
    code = re.sub(r"^import .*?;\s*$", "", code, flags=re.M | re.S)
    code = re.sub(r"^export\s+(async\s+function|function|const|let|class)", r"\1", code, flags=re.M)
    code = re.sub(r"^export\s*\{[^}]*\};?\s*$", "", code, flags=re.M)
    code = code.replace('import.meta', '({url:""})')
    return code


def syntax_check(path, ctx):
    src = open(path, encoding="utf-8").read()
    body = strip_module(src)
    wrapped = "(function(){\n" + body + "\n})"
    try:
        ctx.eval(wrapped)
        return True, ""
    except Exception as exc:  # noqa: BLE001
        return False, str(exc)


def run_engine(cases):
    ctx = quickjs.Context()
    math_js = strip_module(open(os.path.join(ROOT, "js/math.js"), encoding="utf-8").read())
    ctx.eval(math_js)
    harness = r"""
    (function(casesJson){
      const cases = JSON.parse(casesJson).cases;
      const datasets = JSON.parse(casesJson).datasets;
      function close(a,b,tol){
        if (a === null || a === undefined || b === null || b === undefined) return a === b;
        if (typeof a === 'string' || typeof b === 'string') return a === b;
        const scale = Math.max(1, Math.abs(a), Math.abs(b));
        return Math.abs(a-b) <= tol*scale;
      }
      function matches(got, exp, tol){
        if (exp === null) return got === null || got === undefined;
        if (Array.isArray(exp)) return Array.isArray(got) && exp.length===got.length && exp.every((e,i)=>matches(got[i],e,tol));
        if (typeof exp === 'object') return exp ? Object.keys(exp).every(k=>matches(got?got[k]:undefined, exp[k], tol)) : false;
        return close(got, exp, tol);
      }
      const out = [];
      for (const c of cases){
        const args = {};
        for (const k of Object.keys(c.args)){
          const v = c.args[k];
          args[k] = (v && v['$ref']) ? datasets[v['$ref']] : v;
        }
        let got, err = null;
        let fn;
        try {
          fn = {
            liquidationPrice: (a)=>liquidationPrice({entry:a.entry, leverage:a.leverage, side:a.side||'long', mmr:a.mmr||0, entryFeeRate:a.entryFeeRate||0, exitFeeRate:a.exitFeeRate||0}),
            liquidationPriceLinear: (a)=>liquidationPriceLinear({entry:a.entry, leverage:a.leverage, side:a.side||'long', mmr:a.mmr||0, feeRate:a.feeRate||0}),
            distanceToLiquidation: (a)=>distanceToLiquidation({entry:a.entry, liquidation:a.liquidation, side:a.side||'long'}),
            positionSize: (a)=>positionSize({entry:a.entry, leverage:a.leverage, collateral:a.collateral}),
            empiricalProbability: (a)=>empiricalProbability(a.days, {side:a.side||'long', distance:a.distance, horizon:a.horizon||7}),
            empiricalFromCloses: (a)=>empiricalFromCloses(a.closes, {side:a.side||'long', distance:a.distance, horizon:a.horizon||7}),
            candlesFromCloses: (a)=>candlesFromCloses(a.closes),
            realizedVol: (a)=>realizedVol(a.days, a.window||30),
            gbmProbability: (a)=>gbmProbability({distance:a.distance, sigma:a.sigma, horizonDays:a.horizonDays||7}),
            riskBand: (a)=>riskBand(a.p),
            liquidationForVenue: (a)=>liquidationForVenue({entry:a.entry, leverage:a.leverage, side:a.side, collateral:a.collateral, venue:a.venue}),
            verdictSentence: (a)=>verdictSentence({asset:a.asset, side:a.side, leverage:a.leverage, distance:a.distance, probability:a.probability, horizon:a.horizon})
          }[c.fn];
          got = fn(args);
        } catch(e){ err = String(e); }
        out.push({id: c.id, ok: err === null && matches(got, c.expected, c.tol||1e-9), got: JSON.stringify(got), expected: JSON.stringify(c.expected), err: err});
      }
      return JSON.stringify(out);
    })
    """
    payload = json.dumps(cases)
    result = ctx.eval(harness)(payload)
    return json.loads(result)


def main():
    ctx = quickjs.Context()
    ok_all = True
    for name in ("math.js", "data.js", "chart.js", "app.js"):
        path = os.path.join(ROOT, "js", name)
        ok, err = syntax_check(path, ctx)
        print(f"{'PARSE OK ' if ok else 'PARSE FAIL'} js/{name}" + ("" if ok else f": {err[:300]}"))
        ok_all = ok_all and ok

    cases = json.load(open(os.path.join(ROOT, "tests/cases.json"), encoding="utf-8"))
    results = run_engine(cases)
    passed = sum(1 for r in results if r["ok"])
    print(f"\nJS engine (QuickJS) conformance: {passed}/{len(results)} PASS")
    for r in results:
        if not r["ok"]:
            print(f"  FAIL {r['id']}: got {str(r['got'])[:160]} expected {str(r['expected'])[:160]} {r['err'] or ''}")
    ok_all = ok_all and passed == len(results)
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main())
