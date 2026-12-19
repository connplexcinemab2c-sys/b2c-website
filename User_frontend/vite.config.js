import { sentryVitePlugin } from "@sentry/vite-plugin";
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), sentryVitePlugin({
    org: "persnol-uu",
    project: "connplex-ticketing-user"
  })],

  esbuild: {
    jsxFactory: 'h',
    jsxFragment: 'Fragment',
  },

  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('react-router') || id.includes('redux')) {
            return 'vendor-react';
          }
          if (id.includes('@mui') || id.includes('@emotion')) {
            return 'vendor-mui';
          }
          if (id.includes('swiper') || id.includes('react-slick') || id.includes('slick-carousel')) {
            return 'vendor-sliders';
          }
          if (id.includes('@sentry')) {
            return 'vendor-sentry';
          }
          if (id.includes('jspdf') || id.includes('html2canvas')) {
            return 'vendor-pdf';
          }
          if (id.includes('ckeditor')) {
            return 'vendor-editor';
          }
          if (id.includes('moment') || id.includes('dayjs')) {
            return 'vendor-dates';
          }
        },
      },
    },
  }
})