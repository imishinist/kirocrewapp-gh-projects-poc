declare module '@kirocrew/app-sdk' {
  export function useAppApi(): {get<T=any>(path:string):Promise<T>;post<T=any>(path:string,body:unknown):Promise<T>}
}
