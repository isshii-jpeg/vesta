-- CreateTable
CREATE TABLE "WbgtSpot" (
    "wbgtNo" INTEGER NOT NULL,
    "prefectureName" TEXT NOT NULL,
    "regionName" TEXT NOT NULL,
    "subregionName" TEXT NOT NULL,
    "spotName" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "prefCds" INTEGER[],

    CONSTRAINT "WbgtSpot_pkey" PRIMARY KEY ("wbgtNo")
);

-- CreateIndex
CREATE INDEX "WbgtSpot_prefectureName_idx" ON "WbgtSpot"("prefectureName");
