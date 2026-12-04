import mongoose from 'mongoose';

async function run() {
  await mongoose.connect('mongodb://connplex:connple222023@13.234.166.228:27017/connplex?authSource=admin');
  const db = mongoose.connection.db;

  const collections = (await db.listCollections().toArray()).map(c => c.name);
  console.log('Collections:', collections.filter(c => /cinema|fran|partner|licen/i.test(c)));

  const cinemas = await db.collection('cinemas').find(
    { deletedStatus: { $ne: 1 } },
    {
      projection: {
        cinemaId: 1,
        cinemaName: 1,
        displayName: 1,
        cinemaLicenseNumber: 1,
        websiteLicenseNumber: 1,
        cinemaLicenseName: 1,
        isActive: 1,
        deletedStatus: 1,
      }
    }
  ).sort({ cinemaId: 1 }).toArray();

  console.log(`\nTotal cinemas (deletedStatus != 1): ${cinemas.length}\n`);
  for (const c of cinemas) {
    console.log(JSON.stringify({
      cinemaId: c.cinemaId,
      cinemaName: c.cinemaName,
      displayName: c.displayName,
      cinemaLicenseNumber: c.cinemaLicenseNumber,
      websiteLicenseNumber: c.websiteLicenseNumber,
      cinemaLicenseName: c.cinemaLicenseName,
      isActive: c.isActive,
    }));
  }

  await mongoose.disconnect();
}

run();
