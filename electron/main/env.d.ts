/// <reference types="vite/client" />

declare module '*.sql?raw' {
  const sql: string;
  export default sql;
}

declare module '*?modulePath' {
  const modulePath: string;
  export default modulePath;
}
