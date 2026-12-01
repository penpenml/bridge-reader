/** br4_* localStorage wrapper (same keys/shapes as v28). */
const store={get(k,d){try{const v=localStorage.getItem("br4_"+k);return v?JSON.parse(v):d}catch(e){return d}},set(k,v){try{localStorage.setItem("br4_"+k,JSON.stringify(v))}catch(e){}}};
export { store };
