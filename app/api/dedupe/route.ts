// The current customer screen uses its confirmed Server Action.
// Retire the unused destructive GET instead of maintaining a second deletion path.
export async function GET() {
    return Response.json({success:false,deletedCount:0,error:'この旧APIは利用できません。顧客管理画面の重複削除をご利用ください。'},
        {status:410,headers:{'Cache-Control':'no-store'}});
}
