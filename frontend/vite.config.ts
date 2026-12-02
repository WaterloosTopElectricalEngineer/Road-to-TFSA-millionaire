import {defineConfig} from 'vite'
import {existsSync,createReadStream,createWriteStream} from 'node:fs'
import {unlink} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'
import {createGzip} from 'node:zlib'

export default defineConfig({
  base:'./',
  plugins:[{
    name:'compress-disclosure-snapshot',
    async closeBundle() {
      const snapshot='dist/data/snapshot.json'
      if(!existsSync(snapshot)) return
      await pipeline(createReadStream(snapshot),createGzip(),createWriteStream(snapshot+'.gz'))
      await unlink(snapshot)
    },
  }],
  build:{rollupOptions:{output:{manualChunks:{charts:['recharts'],react:['react','react-dom/client']}}}},
})
