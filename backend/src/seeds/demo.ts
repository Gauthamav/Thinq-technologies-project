import mongoose from "mongoose";
import { Branch, Customer, Loan, connectDatabase } from "../config/database.js";

try {
  await connectDatabase();
  await Promise.all([Branch.init(), Customer.init(), Loan.init()]);
  await mongoose.connection.transaction(async session => {
    for (const fixture of [{ name: "Kochi", code: "KCH" }, { name: "Kannur", code: "KNR" }]) {
      const branch = await Branch.findOneAndUpdate({ code: fixture.code }, { $setOnInsert: fixture }, { upsert: true, new: true, session });
      const email = "sample-" + fixture.code.toLowerCase() + "@example.test";
      const customer = await Customer.findOneAndUpdate(
        { branchId: branch._id, email, deletedAt: null },
        { $setOnInsert: { name: fixture.name + " Sample Customer", branchId: branch._id, email } },
        { upsert: true, new: true, session },
      );
      for (const amount of ["10000.00", "75000.00"]) {
        const fields = { customerId: customer._id, branchId: branch._id, amount: mongoose.Types.Decimal128.fromString(amount), requiredApprovalLevel: 1 };
        await Loan.updateOne(fields, { $setOnInsert: fields }, { upsert: true, session });
      }
    }
  }, { readPreference: "primary", writeConcern: { w: "majority" } });
  console.log("Demo branches, customers and loans are available.");
} finally {
  await mongoose.disconnect();
}
