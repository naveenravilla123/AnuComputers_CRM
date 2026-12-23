import {cookies} from "next/headers";
import {redirect} from "next/navigation";
import {adminSessionAccess,administratorIdentity} from "@/lib/session";
import Workspace from "@/components/workspace";
import {prisma} from "@/lib/prisma";

export const dynamic="force-dynamic";
export default async function Home(){
 const access=await adminSessionAccess(cookies().get("anu_session")?.value);
 if(!access)redirect("/login");
 const administrator=await administratorIdentity(access).catch(()=>null);

 try{const [sales,service,activeRepairs,unpaid]=await Promise.all([
 prisma.invoice.aggregate({where:{orderId:{not:null},status:"PAID"},_sum:{total:true}}),
 prisma.invoice.aggregate({where:{caseId:{not:null},orderId:null,status:"PAID"},_sum:{total:true}}),
 prisma.serviceCase.count({where:{status:{notIn:["DELIVERED","CLOSED","CANCELLED","COMPLETED"]}}}),
 prisma.invoice.aggregate({where:{status:"UNPAID"},_sum:{total:true}})
 ]);const salesRevenue=Number(sales._sum.total||0),serviceRevenue=Number(service._sum.total||0);
 return <Workspace administratorName={administrator?.name} metrics={{salesRevenue,serviceRevenue,totalRevenue:salesRevenue+serviceRevenue,activeRepairs,unpaid:Number(unpaid._sum.total||0)}}/>;
 }catch{return <Workspace administratorName={administrator?.name} metrics={null}/>;}
}
