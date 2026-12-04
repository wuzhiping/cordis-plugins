const fs=require('fs');
const lines=fs.readFileSync('lib/client.js','utf8').split(/\r?\n/);
// 把 header 區塊（817..900，1-based）換成 stub，看錯誤是否移動
const stub=lines.slice();
stub.splice(816, 900-817+1, '        const header = null');
fs.writeFileSync('_t1.js', stub.join('\n'));
console.log('已產生 _t1.js');
