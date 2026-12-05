// Tizon Books · Vite. No "public" folder: the two icons sit next to
// index.html and are bundled from there, so a stray file or folder named
// "public" in the repository can never break the build.
// The libraries (Firebase, React) go in files of their own: they change
// rarely, so after an update the browser keeps them and fetches only the
// app's own code. Rarely used screens load on demand (see lazy.jsx).
export default {
  publicDir: false,
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules\/(firebase|@firebase)\//.test(id)) return 'lib-firebase';
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'lib-react';
        },
      },
    },
  },
};
