import { describe, expect, it } from 'vitest';
import { findings, markdown, type AuditJson } from '../scripts/deps-audit';

/**
 * The dependency report reads `npm audit --json`. These fixtures are trimmed
 * copies of its real shape: a development-only advisory reached through a
 * chain of packages (the picomatch case), and a production one with a fix
 * inside the current ranges.
 */
const advisory = (name: string, severity: string, range: string) => ({
  source: 1,
  name,
  dependency: name,
  title: `${name} advisory`,
  url: `https://github.com/advisories/GHSA-${name}`,
  severity,
  range,
});

const runtimeLib = {
  name: 'some-runtime-lib',
  isDirect: false,
  via: [advisory('some-runtime-lib', 'moderate', '<1.2.3')],
  effects: ['next'],
  fixAvailable: true,
};
const next = { name: 'next', isDirect: true, via: ['some-runtime-lib'], effects: [], fixAvailable: true };

const all: AuditJson = {
  vulnerabilities: {
    picomatch: {
      name: 'picomatch',
      isDirect: false,
      via: [advisory('picomatch', 'high', '<=4.0.7')],
      effects: ['micromatch', 'tinyglobby'],
      // npm proposing another major of a direct dependency is not a fix in range.
      fixAvailable: { name: 'vitest', version: '3.1.4', isSemVerMajor: true },
    },
    micromatch: { name: 'micromatch', isDirect: false, via: ['picomatch'], effects: ['tailwindcss'], fixAvailable: true },
    tinyglobby: { name: 'tinyglobby', isDirect: false, via: ['picomatch'], effects: ['vitest', 'tailwindcss'], fixAvailable: true },
    tailwindcss: { name: 'tailwindcss', isDirect: true, via: ['micromatch', 'tinyglobby'], effects: [], fixAvailable: true },
    vitest: { name: 'vitest', isDirect: true, via: ['tinyglobby'], effects: [], fixAvailable: false },
    'some-runtime-lib': runtimeLib,
    next,
  },
};

const production: AuditJson = {
  vulnerabilities: {
    'some-runtime-lib': runtimeLib,
    next,
  },
};

describe('dependency audit report', () => {
  it('reports one finding per advisory, not one per dependent in the chain', () => {
    expect(findings(all, production).map((f) => f.package)).toEqual(['some-runtime-lib', 'picomatch']);
  });

  it('separates what the site runs from development tools, production first', () => {
    const [runtime, devOnly] = findings(all, production);
    expect(runtime).toMatchObject({ package: 'some-runtime-lib', production: true, via: ['next'], fixInRange: true });
    expect(devOnly).toMatchObject({ package: 'picomatch', production: false, severity: 'high' });
  });

  it('names the direct dependencies that bring a transitive package in', () => {
    const devOnly = findings(all, production).find((f) => f.package === 'picomatch');
    expect(devOnly?.via).toEqual(['tailwindcss', 'vitest']);
  });

  it('never presents npm’s change of major version as a fix', () => {
    const devOnly = findings(all, production).find((f) => f.package === 'picomatch');
    expect(devOnly?.fixInRange).toBe(false);
    expect(markdown(findings(all, production))).not.toContain('3.1.4');
  });

  it('says so when nothing is known, and points elsewhere when something is', () => {
    expect(markdown([])).toContain('אין פגיעויות ידועות');
    const report = markdown(findings(all, production));
    expect(report).toContain('| גבוהה | `picomatch` `<=4.0.7` | פיתוח בלבד | tailwindcss, vitest |');
    expect(report).toContain('אין להריץ `npm audit fix --force`');
    expect(report).toContain('docs/DEPENDENCIES.md');
  });
});
