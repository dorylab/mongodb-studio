import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { monacoAssets } from '@getdory/app-ui/monaco-vite';

export default defineConfig({ plugins: [monacoAssets(), react()] });
