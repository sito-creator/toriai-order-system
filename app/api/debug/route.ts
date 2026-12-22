export async function GET() {
    return Response.json({ error: 'このAPIは利用できません。' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}
