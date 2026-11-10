// Pemeriksa kode frontend.
//
// Aturannya sengaja dipilih sedikit dan tegas: yang benar-benar menandai bug —
// variabel salah ketik, dependensi useEffect yang tertinggal (penyebab layar
// menampilkan data lama), dan aturan Hooks. Gaya penulisan (titik koma, kutip,
// panjang baris) tidak diatur supaya pemeriksa ini tidak jadi berisik dan
// akhirnya diabaikan.

import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import react from 'eslint-plugin-react'
import tseslint from 'typescript-eslint'

export default [
  {
    ignores: ['dist/**', 'dist-mobile/**', 'node_modules/**', 'src-tauri/**',
              'dev-dist/**', 'public/**'],
  },
  js.configs.recommended,
  { ...tseslint.configs.base, files: ['**/*.{ts,tsx}'] },
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.es2021 },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: { 'react-hooks': reactHooks, react },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Tanpa aturan ini, komponen yang hanya dipakai sebagai tag JSX
      // (mis. `<Icon />` dari prop `icon: Icon`) dianggap tidak terpakai.
      'react/jsx-uses-vars': 'error',
      'react/jsx-uses-react': 'error',
      // no-undef TIDAK memeriksa nama tag JSX: `<Icon />` tanpa Icon di
      // lingkup lolos pemeriksa, lalu layar mati saat dibuka. Aturan ini yang
      // menangkapnya — pernah terjadi di Penarikan Kayu.
      'react/jsx-no-undef': 'error',
      // Aturan yang benar-benar menandai bug tetap menyala.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // Aturan gaya baru di plugin v7 dimatikan: pola `useEffect(() => { muat() }, [x])`
      // dipakai di hampir semua layar dan berjalan benar. Menyalakannya berarti
      // 120+ galat pada kode yang sehat — pemeriksa seperti itu akan diabaikan,
      // dan justru menutupi temuan yang nyata.
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/static-components': 'off',
      'react-hooks/immutability': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
      'react-hooks/refs': 'off',
      // JSX membuat komponen "tidak terpakai" menurut parser biasa; abaikan
      // nama berawalan huruf besar dan argumen yang sengaja dibiarkan.
      'no-unused-vars': ['warn', {
        varsIgnorePattern: '^[A-Z_]',
        argsIgnorePattern: '^_',
        caughtErrors: 'none',
      }],
      'no-undef': 'error',
      'no-empty': ['warn', { allowEmptyCatch: true }],
      // dialog bawaan peramban dapat diabaikan di aplikasi desktop dan WebView:
      // konfirmasi hapus harus memakai ConfirmModal, pesan memakai toast.
      'no-restricted-globals': ['error',
        { name: 'confirm', message: 'Pakai useConfirm() dari components/ConfirmModal.' },
        { name: 'alert', message: 'Pakai toast dari react-hot-toast.' },
      ],
      'no-restricted-properties': ['error',
        { object: 'window', property: 'confirm', message: 'Pakai useConfirm() dari components/ConfirmModal.' },
        { object: 'window', property: 'alert', message: 'Pakai toast dari react-hot-toast.' },
      ],
    },
  },
  {
    // Berkas uji berjalan di Node (Vitest), bukan di peramban.
    files: ['**/*.test.{js,jsx,ts,tsx}'],
    languageOptions: { globals: { ...globals.node, ...globals.vitest } },
  },
  {
    // Berkas konfigurasi (vite, tailwind, postcss) dijalankan Node: `process` sah.
    files: ['*.config.{js,ts,mjs,cjs}'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // TypeScript: `tsc --noEmit` (npm run typecheck) yang memeriksa nama & tipe.
    files: ['**/*.{ts,tsx}'],
    rules: {
      'no-undef': 'off',
      'no-unused-vars': 'off',
      // padanan no-unused-vars yang paham tipe (impor type-only tidak dihitung terpakai palsu)
      '@typescript-eslint/no-unused-vars': ['warn', {
        varsIgnorePattern: '^[A-Z_]',
        argsIgnorePattern: '^_',
        caughtErrors: 'none',
      }],
    },
  },
]
