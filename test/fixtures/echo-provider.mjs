// A provider kept outside the app, as an owner would keep one on their own machine.
import { Provider } from 'loopzero-sdk'

export default Provider.create({
  name: 'local-echo',
  apiMode: 'anthropic_messages',
  envVars: [],
  authType: 'none',
  baseUrl: 'http://local-echo.invalid',
  fallbackModels: ['echo'],
})
