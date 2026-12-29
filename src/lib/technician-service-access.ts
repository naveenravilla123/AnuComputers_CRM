import {amcIntakeFields} from "./amc-object-intake";
import type { SecurityFieldCatalog } from "./security-field-catalog";

const readFields: Record<string,string[]> = {
  Customer:["name","phone"], ServiceCase:["customerId","issue","status","priority","estimate","approvedAt"],
  Asset:["brand","model","serialNumber","condition","receivedAccessories"],
  JobCard:["diagnosis","notes","laborCost","status","technicianId","deliveredAt"],
  Staff:["name"], Product:["name","sku","price","cost","active"],
  Stock:["qty","reserved","branchId"], Branch:["name"], Invoice:["number"],
};
const editFields: Record<string,string[]> = {
  ServiceCase:["customerId","issue","status","priority","estimate","approvedAt"],
  JobCard:["diagnosis","notes","laborCost","status","technicianId","deliveredAt"],
};
export function technicianServiceAccess(catalog: SecurityFieldCatalog) {
  const readable={...readFields,...Object.fromEntries(Object.entries(amcIntakeFields).filter(([entity])=>!!catalog[entity]))};
  return {
    permissions:[...Object.keys(readable).map(object=>object+":READ"),"ServiceCase:CREATE","ServiceCase:EDIT","JobCard:EDIT"],
    fieldPermissions:Object.entries(readable).flatMap(([entity,keys])=>keys.flatMap(key=>{
      const field=catalog[entity]?.find(field=>field.key===key);
      return field?[entity+":"+key+":READ",...(field.editable&&editFields[entity]?.includes(key)?[entity+":"+key+":EDIT"]:[])]:[];
    })),
  };
}
