import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const isWatch = process.argv.includes('--watch');
const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function copyStaticAssets() {
  fs.mkdirSync(distDir, { recursive: true });

  // The project-root manifest is directly loadable after a build and points
  // into dist/. A packaged extension has dist/ as its root, so remove that
  // prefix when emitting the production manifest.
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  const normalizePackagePaths = (value) => {
    if (Array.isArray(value)) return value.map(normalizePackagePaths);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, normalizePackagePaths(child)]));
    }
    return typeof value === 'string' && value.startsWith('dist/') ? value.slice('dist/'.length) : value;
  };
  fs.writeFileSync(
    path.join(distDir, 'manifest.json'),
    `${JSON.stringify(normalizePackagePaths(manifest), null, 2)}\n`
  );

  // HTML & CSS pages
  const staticFiles = [
    ['src/popup/popup.html', 'popup/popup.html'],
    ['src/popup/popup.css', 'popup/popup.css'],
    ['src/preview/preview.html', 'preview/preview.html'],
    ['src/preview/preview.css', 'preview/preview.css'],
    ['src/settings/settings.html', 'settings/settings.html'],
    ['src/settings/settings.css', 'settings/settings.css'],
    ['src/content/styles.css', 'content/styles.css'],
  ];

  for (const [srcRel, destRel] of staticFiles) {
    const srcPath = path.join(rootDir, srcRel);
    const destPath = path.join(distDir, destRel);
    if (fs.existsSync(srcPath)) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(srcPath, destPath);
    }
  }

  // Assets (icons, fonts)
  copyRecursive(path.join(rootDir, 'src/assets'), path.join(distDir, 'assets'));

  // KaTeX CSS & fonts for offline preview/HTML
  const katexDist = path.join(rootDir, 'node_modules/katex/dist');
  if (fs.existsSync(katexDist)) {
    fs.mkdirSync(path.join(distDir, 'vendor/katex'), { recursive: true });
    fs.copyFileSync(path.join(katexDist, 'katex.min.css'), path.join(distDir, 'vendor/katex/katex.min.css'));
    copyRecursive(path.join(katexDist, 'fonts'), path.join(distDir, 'vendor/katex/fonts'));
  }

  // Highlight.js theme CSS for offline preview
  const hljsCss = path.join(rootDir, 'node_modules/highlight.js/styles/github.min.css');
  const hljsDarkCss = path.join(rootDir, 'node_modules/highlight.js/styles/github-dark.min.css');
  if (fs.existsSync(hljsCss)) {
    fs.mkdirSync(path.join(distDir, 'vendor/hljs'), { recursive: true });
    fs.copyFileSync(hljsCss, path.join(distDir, 'vendor/hljs/github.min.css'));
    if (fs.existsSync(hljsDarkCss)) {
      fs.copyFileSync(hljsDarkCss, path.join(distDir, 'vendor/hljs/github-dark.min.css'));
    }
  }
}

const entryPoints = {
  'background/background': 'src/background/background.ts',
  'content/content': 'src/content/content.ts',
  'popup/popup': 'src/popup/popup.ts',
  'preview/preview': 'src/preview/preview.ts',
  'settings/settings': 'src/settings/settings.ts',
};

const buildOptions = {
  entryPoints,
  bundle: true,
  outdir: distDir,
  format: 'iife',
  platform: 'browser',
  target: ['firefox115'],
  // Keep the large exporter dependency graph out of the popup's startup path.
  // Popup and preview load this module only after the user starts an export.
  external: ['../exporters/index.js'],
  sourcemap: false,
  minify: false,
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
};

const exporterBuildOptions = {
  entryPoints: ['src/exporters/index.ts'],
  bundle: true,
  outfile: path.join(distDir, 'exporters/index.js'),
  format: 'esm',
  platform: 'browser',
  target: ['firefox140'],
  sourcemap: false,
  minify: false,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"production"' },
};

async function main() {
  copyStaticAssets();
  if (isWatch) {
    const ctx = await esbuild.context(buildOptions);
    const exporterCtx = await esbuild.context(exporterBuildOptions);
    await Promise.all([ctx.watch(), exporterCtx.watch()]);
    console.log('Watching for changes...');
  } else {
    await Promise.all([esbuild.build(buildOptions), esbuild.build(exporterBuildOptions)]);
    console.log('Build completed successfully.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
