// Isolated contract fixture, not a substitute for the real host integration test.
import React,{createContext,useContext} from 'react'
const Context=createContext<any>(null)
export const ApiProvider=Context.Provider
export function useAppApi(){const api=useContext(Context);if(!api)throw Error('missing API provider');return api}
