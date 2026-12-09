import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router-dom)[\\/]/,
              priority: 30,
            },
            {
              name: 'tiptap-yjs',
              test: /[\\/]node_modules[\\/](@tiptap|prosemirror|yjs|y-protocols|lib0)[\\/]/,
              priority: 25,
            },
            {
              name: 'dnd-kit',
              test: /[\\/]node_modules[\\/]@dnd-kit[\\/]/,
              priority: 20,
            },
            {
              name: 'socket-io',
              test: /[\\/]node_modules[\\/](socket\.io-client|engine\.io-client)[\\/]/,
              priority: 15,
            },
          ],
        },
      },
    },
  },
});
