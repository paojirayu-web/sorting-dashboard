import * as dotenv from 'dotenv';
import path from 'path';

// Load .env.local before db module reads env
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

import { getKilnSortDirectConnection } from '../lib/db';

async function checkData() {
    console.log('Connecting to database...');
    console.log('Config:', {
        server: process.env.DB_KILN_SORT_SERVER || '192.168.2.31',
        database: process.env.DB_KILN_SORT_NAME || 'Db_Sorting',
        user: process.env.DB_KILN_SORT_USER || process.env.DB_USER,
    });

    try {
        const pool = await getKilnSortDirectConnection();
        console.log('Fetching sample data from dbo.v_rpt_sort...');
        const result = await pool.request().query('SELECT TOP 2 * FROM dbo.v_rpt_sort');

        if (result.recordset.length === 0) {
            console.log('No data found in View dbo.v_rpt_sort');
        } else {
            console.log('Sample Data Structure:');
            console.dir(result.recordset[0], { depth: null });

            console.log('\nColumn Names:');
            console.log(Object.keys(result.recordset[0]));
        }

        await pool.close();
        process.exit(0);
    } catch (err: any) {
        console.error('Failed to fetch data:');
        console.error(JSON.stringify(err, Object.getOwnPropertyNames(err), 2));
        process.exit(1);
    }
}

checkData();
