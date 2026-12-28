// M-1 build-time variables (vite build --mode native → apps/mobile). All optional; the web build uses none of them.
interface ImportMetaEnv {
  /** 'native' in the store-app build */
  readonly VITE_PLATFORM?: string;
  /** absolute API base for the store app, e.g. https://app.worldmiceclub.com/api */
  readonly VITE_API_BASE_URL?: string;
  /** hosts whose universal / app links open inside the app (comma separated; default: the API host) */
  readonly VITE_APP_LINK_HOSTS?: string;
  /** bundle id / application id sent with the native push token */
  readonly VITE_APP_ID?: string;
}
