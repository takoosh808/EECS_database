import { NextRequest, NextResponse } from "next/server";
import pool from "../../../../../db/init/db_index";

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req);

  if (denied) {
    return denied;
  }

  const client = await pool.connect();

  try {
    const body = await req.json();

    const {
      asset_id,
      name,
      description,
      image_url,
      location,
      serial_number,
      category_ids,
    } = body;

    // -------------------------
    // 1. Validate input
    // -------------------------

    if (!asset_id || typeof asset_id !== "string") {
      return NextResponse.json({ error: "Invalid asset_id" }, { status: 400 });
    }

    if (!name || typeof name !== "string") {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }

    if (!serial_number || typeof serial_number !== "string") {
      return NextResponse.json(
        { error: "Serial number is required" },
        { status: 400 },
      );
    }

    if (!Array.isArray(category_ids)) {
      return NextResponse.json(
        { error: "asset must have a category" },
        { status: 400 },
      );
    }

    // -------------------------
    // 2. Start transaction
    // -------------------------

    await client.query("BEGIN");

    // -------------------------
    // 3. Insert asset
    // -------------------------

    const result = await client.query(
      `
      INSERT INTO assets (
        asset_id,
        name,
        description,
        image_url,
        location,
        serial_number
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
      `,
      [
        asset_id,
        name,
        description ?? null,
        image_url ?? null,
        location ?? null,
        serial_number,
      ],
    );

    // -------------------------
    // 4. Insert categories
    // -------------------------

    for (const category_id of category_ids) {
      await client.query(
        `
        INSERT INTO asset_categories (
          asset_id,
          category_id
        )
        VALUES ($1, $2)
        `,
        [asset_id, category_id],
      );
    }

    // -------------------------
    // 5. Commit transaction
    // -------------------------

    await client.query("COMMIT");

    return NextResponse.json(result.rows[0], { status: 201 });
  } catch (error) {
    // Undo everything if anything failed
    await client.query("ROLLBACK");

    console.error("Error creating asset:", error);

    return NextResponse.json(
      { error: "Failed to create asset" },
      { status: 500 },
    );
  } finally {
    client.release();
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
