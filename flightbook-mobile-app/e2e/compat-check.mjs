#!/usr/bin/env node
/**
 * Old-device compatibility check for the production bundle (iOS and Android).
 *
 * The app supports devices below Angular 22's own minimum (iOS/Safari 17,
 * Chrome 119):
 *   - iOS 16.4: IPHONEOS_DEPLOYMENT_TARGET, `iOS >=16.4` in browserslist.
 *   - Android: minSdk 24 (Android 7). What runs the app there is the System
 *     WebView (Chromium), updated through the Play Store independently of the
 *     OS - but only up to Chrome 119 on Android 7 and 138 on Android 8/9.
 *     browserslist says `Chrome >=111`, so that is the floor checked here.
 *
 * browserslist makes esbuild lower *syntax* and CSS for these targets. Runtime
 * APIs cannot be lowered: if Angular, Ionic or a library starts calling one
 * these devices lack, the build passes and the app breaks there. This scans
 * the built bundle for such APIs.
 *
 *   node compat-check.mjs          # production build into out/compat-build, then scan
 *   node compat-check.mjs <dir>    # scan an existing build (the folder with the .js files)
 *
 * Exit code 1 when an API newer than a target is found that no `allow` rule
 * explains. Then either add a targeted polyfill (to src/polyfills.ts) or, after
 * checking the printed context, an `allow` rule saying why that use is safe.
 *
 * A pattern scan, not a parser: it can miss an API reached indirectly, and it
 * says nothing about behaviour differences. After a major upgrade, a run in an
 * iOS 16.4 simulator and an old-WebView Android emulator is still the real test.
 */
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const E2E = dirname(fileURLToPath(import.meta.url));
const APP = dirname(E2E);

/** Keep in step with ../browserslist. */
const TARGETS = [
    { name: 'iOS 16.4', engine: 'safari', version: '16.4' },
    { name: 'Android WebView 111', engine: 'chrome', version: '111' },
];

/** Not shipped in that engine (yet), or so recent that it is newer than any target. */
const NEVER = 'none';

/**
 * Runtime APIs, with the Safari and Chrome versions that shipped them. Only
 * APIs newer than at least one target are listed.
 *
 * `allow` regexes run against ~120 characters around each match (kept short,
 * so a feature check elsewhere on a minified line cannot excuse a real call);
 * a match is fine when one of them hits.
 */
const JS_RULES = [
    { name: 'Promise.withResolvers', safari: '17.4', chrome: '119', re: /Promise\.withResolvers\b/g },
    { name: 'Promise.try', safari: '18.2', chrome: '128', re: /Promise\.try\b/g },
    { name: 'Object.groupBy / Map.groupBy', safari: '17.4', chrome: '117', re: /\b(?:Object|Map)\.groupBy\b/g },
    {
        name: 'Set methods (union, intersection, ...)',
        safari: '17.0',
        chrome: '122',
        re: /\.(?:union|intersection|difference|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom)\(/g,
        allow: [
            // Called inside a library's own definition of such a method (the
            // `collections` sorted-set in the IGC worker:
            // Z.prototype.symmetricDifference=function(){this.union(...)...}),
            // or a polyfill assigning one. Not the native Set method.
            /\.prototype\.(?:union|intersection|difference|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom)\s*=\s*function/,
            // A call with two or more arguments: the native Set methods take
            // exactly one. These are Cesium's static geometry helpers in the
            // lazy 3D-viewer chunk - Rectangle.intersection(a, b, result),
            // BoundingSphere.union(a, b, result), AxisAlignedBoundingBox.union,
            // ShaderDestination.union(a, b) - not Set.prototype methods.
            /\.(?:union|intersection)\((?:[^(),]|\([^()]*\))+,/,
        ],
    },
    { name: 'Array.fromAsync', safari: '16.4', chrome: '121', re: /\bArray\.fromAsync\b/g },
    { name: 'ArrayBuffer transfer', safari: '17.4', chrome: '114', re: /\.transfer(?:ToFixedLength)?\(/g },
    { name: 'Iterator helpers', safari: '18.4', chrome: '122', re: /\bIterator\.(?:from|prototype)\b/g },
    { name: 'URL.canParse', safari: '17.0', chrome: '120', re: /\bURL\.canParse\b/g },
    { name: 'URL.parse', safari: '18.0', chrome: '126', re: /\bURL\.parse\(/g },
    { name: 'AbortSignal.any', safari: '17.4', chrome: '116', re: /\bAbortSignal\.any\b/g },
    {
        name: 'RegExp.escape',
        safari: '18.2',
        chrome: '136',
        re: /\bRegExp\.escape\b/g,
        allow: [
            // `collections` (IGC worker) polyfills it: RegExp.escape||(RegExp.escape=...).
            /RegExp\.escape\s*\|\|/,
        ],
    },
    {
        name: 'Float16Array',
        safari: '18.2',
        chrome: '135',
        re: /\bFloat16Array\b/g,
        allow: [
            // Feature-detected (get-intrinsic: typeof Float16Array>"u"?undefined:...)
            // or only a name in a list of typed-array names.
            /typeof\s+Float16Array/,
            /[`'"%]Float16Array[`'"%]/,
        ],
    },
    { name: 'Error.isError', safari: NEVER, chrome: NEVER, re: /\bError\.isError\b/g },
    { name: 'Math.sumPrecise', safari: NEVER, chrome: NEVER, re: /\bMath\.sumPrecise\b/g },
    { name: 'Element.checkVisibility', safari: '17.4', chrome: '105', re: /\.checkVisibility\(/g },
    { name: 'Popover API', safari: '17.0', chrome: '114', re: /\.(?:showPopover|hidePopover|togglePopover)\(/g },
    {
        name: 'requestIdleCallback',
        safari: NEVER,
        chrome: '47',
        re: /requestIdleCallback/g,
        allow: [
            // Feature-detected, with a fallback (Ionic's rIC helper).
            /[`'"]requestIdleCallback[`'"]\s*in\s+window/,
            /typeof\s+(?:window\.)?requestIdleCallback/,
        ],
    },
];

/** CSS that esbuild does not lower. */
const CSS_RULES = [
    { name: '@starting-style', safari: '17.5', chrome: '117', re: /@starting-style\b/g },
    { name: '@scope', safari: '17.4', chrome: '118', re: /@scope\b/g },
    { name: 'light-dark()', safari: '17.5', chrome: '123', re: /\blight-dark\(/g },
    { name: 'transition-behavior', safari: '17.4', chrome: '117', re: /\btransition-behavior\s*:/g },
    { name: 'content-visibility', safari: '18.0', chrome: '85', re: /\bcontent-visibility\s*:/g },
    // esbuild lowers nesting for these targets; a leftover `&` means it did not.
    { name: 'CSS nesting (&)', safari: '16.5', chrome: '112', re: /&\s*[:.\[>+~]|\s&\s*\{/g },
];

/** True when `shipped` is later than `target` ('17.4' vs '16.4'). */
function newer(shipped, target) {
    if (shipped === NEVER) {
        return true;
    }
    const a = shipped.split('.').map(Number);
    const b = target.split('.').map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if ((a[i] ?? 0) !== (b[i] ?? 0)) {
            return (a[i] ?? 0) > (b[i] ?? 0);
        }
    }
    return false;
}

function build() {
    const out = join(E2E, 'out', 'compat-build');
    console.log('▶ building production bundle');
    try {
        // Output only on failure: the build's CommonJS / browserslist warnings
        // would bury the result.
        execSync(`npx ng build --configuration production --output-path "${out}"`, {
            cwd: APP,
            stdio: 'pipe',
            maxBuffer: 64 * 1024 * 1024,
        });
    } catch (error) {
        process.stderr.write(`${error.stdout ?? ''}${error.stderr ?? ''}`);
        console.error('✗ build failed');
        process.exit(2);
    }
    return join(out, 'browser');
}

function files(dir, ext) {
    return readdirSync(dir).flatMap(name => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
            return files(path, ext);
        }
        return path.endsWith(ext) ? [path] : [];
    });
}

/** Every match of every rule that no `allow` rule explains. */
function scan(dir, ext, rules) {
    const findings = [];
    let allowed = 0;
    for (const file of files(dir, ext)) {
        const text = readFileSync(file, 'utf8');
        for (const rule of rules) {
            for (const match of text.matchAll(rule.re)) {
                const near = text.slice(Math.max(0, match.index - 120), match.index + match[0].length + 120);
                if (rule.allow?.some(re => re.test(near))) {
                    allowed++;
                    continue;
                }
                const context = text.slice(Math.max(0, match.index - 150), match.index + match[0].length + 150);
                findings.push({ rule, file: relative(dir, file), context: context.replace(/\s+/g, ' ') });
            }
        }
    }
    return { findings, allowed };
}

const dir = process.argv[2] ?? build();
const js = scan(dir, '.js', JS_RULES);
const css = scan(dir, '.css', CSS_RULES);
const findings = [...js.findings, ...css.findings];

let failed = false;
for (const target of TARGETS) {
    const problems = findings.filter(f => newer(f.rule[target.engine], target.version));
    if (problems.length === 0) {
        console.log(`✓ ${target.name}: no newer APIs found`);
        continue;
    }
    failed = true;
    console.log(`✗ ${target.name}: ${problems.length} use(s) of newer APIs\n`);
    for (const { rule, file, context } of problems) {
        console.log(`  ${rule.name}  (Safari ${rule.safari}, Chrome ${rule.chrome})  in ${file}`);
        console.log(`    …${context}…\n`);
    }
}
console.log(`  (${js.allowed + css.allowed} known-safe uses skipped)`);

if (failed) {
    console.log('\nAdd a targeted polyfill to src/polyfills.ts, or an `allow` rule in compat-check.mjs if the use is safe.');
    process.exit(1);
}
