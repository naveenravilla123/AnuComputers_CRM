import type { Prisma } from "@prisma/client";

type Rule = {
  max?: number;
  required?: boolean;
  type?: "TEXTAREA" | "EMAIL" | "PHONE" | "NUMBER";
  pattern?: RegExp;
};

const name: Rule = { required: true, max: 150 };
const phone: Rule = { max: 40, type: "PHONE" };
const email: Rule = { max: 254, type: "EMAIL", pattern: /^\S+@\S+\.\S+$/ };
const longText: Rule = { max: 1000, type: "TEXTAREA" };

const editableFields: Record<string, Record<string, Rule>> = {
  Customer: { name, phone: { ...phone, required: true }, email, address: longText, source: { required: true, max: 50 } },
  Lead: { name, phone, source: { required: true, max: 50 }, interest: longText },
  Product: { name, brand: { max: 150 }, category: { required: true, max: 100 } },
  Supplier: { name, phone, email, gstin: { max: 15, pattern: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i } },
  Branch: { name, address: longText },
  Asset: { brand: name, model: { max: 150 }, serialNumber: { max: 150 }, condition: longText, receivedAccessories: longText },
  Stock: { reorderPoint: { required: true, type: "NUMBER" } },
  Warranty: { terms: longText },
};

export function editableRecordFields(entity: string) {
  return Object.hasOwn(editableFields, entity) ? editableFields[entity] : {};
}

export function parseStandardRecordChanges(entity: string, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("Invalid standard fields");
  const fields=editableRecordFields(entity);
  const changes: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(input)) {
    if(!Object.hasOwn(fields,key))throw Error("Standard field is managed by its workflow: "+key);
    const rule=fields[key];
    if(rule.type==="NUMBER"){
      if(typeof value!=="number"||!Number.isSafeInteger(value)||value<0||value>2147483647)throw Error("Invalid value: "+key);
      changes[key]=value;
    }else{
      if(typeof value!=="string")throw Error("Invalid value: "+key);
      const text=value.trim();
      if((rule.required&&!text)||text.length>(rule.max??150)||text&&rule.pattern&&!rule.pattern.test(text))throw Error("Invalid value: "+key);
      changes[key]=text?key==="gstin"?text.toUpperCase():text:null;
    }
  }
  return changes;
}

export async function updateStandardRecord(tx:Prisma.TransactionClient,entity:string,id:string,data:ReturnType<typeof parseStandardRecordChanges>){
  const where={id};
  switch(entity){
    case "Customer": return tx.customer.update({where,data});
    case "Lead": return tx.lead.update({where,data});
    case "Product": return tx.product.update({where,data});
    case "Supplier": return tx.supplier.update({where,data});
    case "Branch": return tx.branch.update({where,data});
    case "Asset": return tx.asset.update({where,data});
    case "Stock": return tx.stock.update({where,data});
    case "Warranty": return tx.warranty.update({where,data});
    default: throw Error("Invalid standard fields");
  }
}
