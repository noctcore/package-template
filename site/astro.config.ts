import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import { createStarlightTypeDocPlugin } from 'starlight-typedoc';
import manifest from '../packages/tplpkg/package.json' with { type: 'json' };
import { writeApiEntries } from './api-pages';
import { DOCS_URL } from './docs-url';

// The API pages are written to src/content/docs/reference/api/ at build time and gitignored.
const [typeDoc, apiGroup] = createStarlightTypeDocPlugin();

export default defineConfig({
  site: DOCS_URL.origin,
  // A wrong base still builds green and 404s every asset; scripts/check-build.ts reads the
  // emitted HTML for that reason.
  base: DOCS_URL.base || '/',
  trailingSlash: 'always',
  integrations: [
    starlight({
      title: '@tplscope/tplpkg',
      description: manifest.description,
      favicon: '/favicon.svg',
      customCss: [
        './src/styles/tokens.css',
        // tpl:if noctcore
        './src/styles/tokens.noctcore.css',
        // tpl:end
        './src/styles/theme.css',
      ],
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/tplowner/tplpkg' }],
      editLink: { baseUrl: 'https://github.com/tplowner/tplpkg/edit/main/site/' },
      expressiveCode: {
        themes: ['github-dark-default', 'github-light'],
        // No window frame around a command. A long line wraps, so a phone hides no code and a block
        // never has to be scrolled with the keyboard.
        defaultProps: { frame: 'none', wrap: true },
        styleOverrides: {
          borderRadius: 'var(--docs-radius)',
          borderColor: 'var(--docs-line)',
          codeBackground: 'var(--docs-code-bg)',
          codeFontFamily: 'var(--docs-font-mono)',
          uiFontFamily: 'var(--docs-font)',
          frames: { frameBoxShadowCssValue: 'none' },
        },
      },
      plugins: [
        typeDoc({
          entryPoints: writeApiEntries(),
          tsconfig: './typedoc.tsconfig.json',
          output: 'reference/api',
          sidebar: { label: 'API', collapsed: true },
          typeDoc: {
            name: '@tplscope/tplpkg',
            excludePrivate: true,
            excludeInternal: true,
            readme: 'none',
            // The plugin drops module pages named README.md while other pages still link to them.
            entryFileName: 'index',
            sort: ['kind', 'alphabetical'],
            // The source is seen through a generated entry file, so its links would point nowhere.
            disableSources: true,
          },
        }),
      ],
      sidebar: [
        // Flat while there is one page of each kind; group them by folder when there are more.
        { label: 'Overview', link: '/' },
        'build/getting-started',
        'learn/traps',
        'reference/stability',
        { label: 'Changelog', link: '/changelog/' },
        apiGroup,
      ],
    }),
  ],
  vite: {
    // Starlight renders some Markdown through Satteri, whose native binding is an optional
    // dependency that Bun's isolated linker keeps next to `satteri` only. Leave it external in
    // Astro 7's prerender environment.
    environments: { prerender: { resolve: { external: ['satteri'] } } },
  },
});
