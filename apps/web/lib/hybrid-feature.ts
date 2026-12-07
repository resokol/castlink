export function hybridExperimentEnabled(hostname:string){
  return process.env.NEXT_PUBLIC_CASTLINK_NODE2_P2P==="1"&&hostname==="node2.castlink.ru";
}
