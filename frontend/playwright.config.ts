import {defineConfig} from '@playwright/test'

export default defineConfig({
  testDir:'./tests',
  use:{
    baseURL:'http://localhost:4175',
    launchOptions:process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{},
  },
  webServer:{command:'npm run dev -- --port 4175 --strictPort',url:'http://localhost:4175',reuseExistingServer:!process.env.CI},
})
