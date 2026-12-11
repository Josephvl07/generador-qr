import { generate } from '../src/lib/batch-engine'

self.onmessage = ({ data }) => generate({ ...data, count: 3, level: 'Medio', height: 1080 },
  event => self.postMessage(event)).catch(error => self.postMessage({ type: 'error', message: error.message }))
