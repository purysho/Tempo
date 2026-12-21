import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Web builds use the GitHub Pages project subpath. The desktop build loads from
// file://, so Vite receives a relative base in `desktop` mode.
export default defineConfig(({ mode }) => {
  const desktop = mode === 'desktop';
  return {
    base: desktop ? './' : '/Tempo/',
    plugins: [react()],
    define: {
      __DESKTOP__: JSON.stringify(desktop),
      __APP_VERSION__: JSON.stringify('1.0.0'),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2022',
      sourcemap: false,
    },
  };
});
