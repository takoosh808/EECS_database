import { NextRequest, NextResponse } from "next/server";
import pool from "../../../../../db/init/db_index";

export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req);

  if (denied) {
    return denied;
  }

  try {
    const { searchParams } = new URL(req.url);
    const asset_id = searchParams.get("asset_id");
    const result = await pool.query(
      `
        SELECT ac.category_id, c.name FROM asset_categories ac JOIN categories c ON ac.category_id = c.category_id WHERE
        asset_id = $1
        `,
      [asset_id],
    );
    return NextResponse.json(result.rows);
  } catch (err) {
    console.error(err);
    return NextResponse.json(
      { error: "Failed to fetch assets" },
      { status: 500 },
    );
  }
}

async function requireAdmin(req: NextRequest): Promise<NextResponse | null> {
  const userId = req.cookies.get("auth_user")?.value?.trim();

  if (!userId) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401 },
    );
  }

  try {
    const result = await pool.query<{ role: string }>(
      "SELECT role FROM users WHERE user_id::text = $1",
      [userId],
    );

    const user = result.rows[0];

    if (!user) {
      return NextResponse.json(
        { error: "Invalid authentication" },
        { status: 401 },
      );
    }

    if (user.role !== "admin") {
      return NextResponse.json(
        { error: "Admin access required" },
        { status: 403 },
      );
    }

    return null;
  } catch (error) {
    console.error("Admin authorization failed:", error);

    return NextResponse.json(
      { error: "Unable to verify access" },
      { status: 503 },
    );
  }
}
