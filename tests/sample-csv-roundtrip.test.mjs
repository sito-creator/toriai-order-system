import assert from 'node:assert/strict';
import test from 'node:test';
import {loadModule,database,nodes,hooks} from './operation-fixture.mjs';
import {csvRecords,decodeProductCsv,productCsvRows} from '../utils/product-csv.ts';
import {contactCsvRows,supplierProductCsvRows} from '../utils/master-csv.ts';
import * as prices from '../utils/product-price.ts';
const Marker=()=>null;
for(const [kind,count]of [['customers',1],['suppliers',1],['products',2],['supplier-products',2]])test(`${kind} actual sample download bytes round-trip through the import parser`,async()=>{
 const d=database();const page=await loadModule(`app/(dashboard)/${kind}/page.tsx`,{...d.deps,
  '@/utils/product-price':prices,'@/app/components/csv-import-button':{default:Marker},
  '@/app/components/master-search':{default:()=>null,MasterSearchRow:()=>null},'@/app/components/dedupe-button':{default:()=>null},
  '@/app/actions/csv':Object.fromEntries(['importCustomersCsv','importSuppliersCsv','importProductsCsv','importSupplierProductsCsv'].map(k=>[k,async()=>{}]))});
 const tree=await page.default();const props=nodes(tree,n=>n.type===Marker)[0].props;
 const h=hooks();let blob,clicked=0;
 const component=await loadModule('app/components/csv-import-button.tsx',{react:h.react},{URL:{createObjectURL:b=>(blob=b,'blob:sample'),revokeObjectURL(){}},document:{createElement:()=>({click(){clicked++}}),body:{appendChild(){},removeChild(){}}}});
 h.reset();const buttons=component.default(props);nodes(buttons,n=>n.type==='button'&&n.props.title==='サンプルCSVのダウンロード')[0].props.onClick();
 assert.equal(clicked,1);const bytes=new Uint8Array(await blob.arrayBuffer());assert.deepEqual([...bytes.slice(0,3)],[239,187,191]);
 const source=decodeProductCsv(bytes.buffer);assert.ok(source.includes('\n'));assert.ok(!source.includes('\\n'));
 let rows;
 if(kind==='products')rows=productCsvRows(source,'own');
 else if(kind==='supplier-products')rows=supplierProductCsvRows(csvRecords(source),'own',[{id:'s1',company_name:'株式会社サンプル商事'},{id:'s2',company_name:'グローバルテック合同会社'}],[{id:'p1',product_name:'サンプル商品A'},{id:'p2',product_name:'導入支援サービス'}]);
 else rows=contactCsvRows(csvRecords(source),'own',kind);
 assert.equal(rows.length,count);assert.ok(rows.every(row=>row.company_id==='own'));
});
