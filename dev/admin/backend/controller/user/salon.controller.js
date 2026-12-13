const mongoose = require("mongoose");
const Salon = require("../../models/salon.model");
const Expert = require("../../models/expert.model");
const Review = require("../../models/review.model");
const Product = require("../../models/product.model");
const User = require("../../models/user.model");
const Favorite = require("../../models/favourite.model");

const { deleteFile } = require("../../middleware/deleteFile");
const {
  getWebCopy,
  resolveLang,
  idfBannerHtml,
  skedisyFooterHtml,
  formatSalonHoursItemHtml,
} = require("../../lib/webPageCopy");
const { authUrls } = require("../../lib/publicAuthPage");
const { getPlatformTax } = require("../../lib/platformTax");
const {
  resolveDetailCardPrep,
} = require("../../services/prepTemplates.service");

const geolib = require("geolib");

const normalizeCityName = (cityName) => {
  return cityName
    .replace(/\s*\(.*?\)$/, "")
    .trim()
    .toLowerCase();
};

// Generate slug from salon name
const generateSlug = (name) => {
  if (!name) return "";
  return name
    .toLowerCase()
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\s-]/g, "") // Remove special characters except spaces and hyphens
    .replace(/\s+/g, "-") // Replace spaces with hyphens
    .replace(/-+/g, "-") // Replace multiple hyphens with single hyphen
    .replace(/^-+|-+$/g, ""); // Remove leading/trailing hyphens
};

// Helper function to get translated category name
const getTranslatedCategoryName = (category, language = 'fr') => {
  if (!category) return 'Other Services';
  
  // Map language codes to field names
  const translationMap = {
    'en': category.nameEn || category.name,
    'fr': category.nameFr || category.nameEn || category.name,
    'pt': category.namePt || category.nameEn || category.name,
  };
  
  // Default to French if language not found
  return translationMap[language] || category.name || 'Other Services';
};

// Find salon by ObjectId prefix (6–24 hex). If several match, prefer slug.
const findSalonByShortId = async (shortId, preferredSlug) => {
  try {
    const prefix = String(shortId || "").toLowerCase();
    if (!/^[0-9a-f]{6,24}$/.test(prefix)) return null;

    const salons = await Salon.find({
      isActive: true,
      isDelete: false,
    }).select("_id name");

    const matches = salons.filter((s) =>
      s._id.toString().toLowerCase().startsWith(prefix)
    );
    if (!matches.length) return null;

    // Prefer exact slug match (avoids serving the wrong salon on 6-char collisions)
    if (preferredSlug) {
      const bySlug = matches.find(
        (s) => generateSlug(s.name) === preferredSlug
      );
      if (bySlug) return bySlug._id.toString();
    }

    // Unique prefix only — never pick an arbitrary collision victim
    if (matches.length === 1) return matches[0]._id.toString();

    return null;
  } catch (error) {
    console.error("[Find Salon By Short ID] Error:", error);
    return null;
  }
};

const { uniqueShortId } = require("../../lib/seoShortId");

let _salonIdPoolCache = { at: 0, ids: null };
async function getActiveSalonIdPool() {
  const now = Date.now();
  if (_salonIdPoolCache.ids && now - _salonIdPoolCache.at < 60_000) {
    return _salonIdPoolCache.ids;
  }
  const rows = await Salon.find({ isActive: true, isDelete: false })
    .select("_id")
    .lean();
  const ids = rows.map((r) => r._id.toString());
  _salonIdPoolCache = { at: now, ids };
  return ids;
}

async function canonicalSalonShortId(salonId) {
  const pool = await getActiveSalonIdPool().catch(() => [
    String(salonId),
  ]);
  return uniqueShortId(salonId, pool);
}

exports.getAll = async (req, res) => {
  try {
    const userId = req.query.userId;
    const latitude = req.query.latitude;
    const longitude = req.query.longitude;
    const search = req.query.search || "";

    console.log("Salon API - Search term:", search);
    console.log("Salon API - Query params:", req.query);

    let user;
    if (userId) {
      user = await User.findOne({ _id: userId });

      if (!user) {
        return res.status(200).json({ status: false, message: "User not found" });
      }

      if (user.isBlock) {
        return res.status(200).json({ status: false, message: "User is blocked. Please contact admin" });
      }
    }

    const {
      publicSalonMatch,
    } = require("../../services/salonAccountLifecycle.service");
    // Build query with search filter
    let query = { ...publicSalonMatch() };
    if (search && search.trim() !== "") {
      const searchTerm = search.trim();
      
      // Enhanced search to include name, address, and city
      query = {
        $and: [
          publicSalonMatch(),
          {
            $or: [
              { name: { $regex: searchTerm, $options: "i" } },
              { "addressDetails.addressLine1": { $regex: searchTerm, $options: "i" } },
              { "addressDetails.landMark": { $regex: searchTerm, $options: "i" } },
              { "addressDetails.city": { $regex: searchTerm, $options: "i" } },
              { "addressDetails.state": { $regex: searchTerm, $options: "i" } },
              { "addressDetails.country": { $regex: searchTerm, $options: "i" } }
            ],
          },
        ],
      };
      
      console.log("Salon API - Enhanced search query:", JSON.stringify(query, null, 2));
    }

    let salons = await Salon.find(query);

    console.log("Salon API - Total salons found:", salons.length);

    if (latitude && longitude) {
      const userLocation = {
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
      };

      const distanceArray = await Promise.all(
        salons.map(async (salon) => {
          const salonLocation = {
            latitude: parseFloat(salon.locationCoordinates.latitude),
            longitude: parseFloat(salon.locationCoordinates.longitude),
          };

          const distanceInMeters = geolib.getDistance(userLocation, salonLocation);
          const distanceInKilometers = distanceInMeters / 1000;

          const isFavorite = userId ? await Favorite.exists({ userId: userId, salonId: salon._id, type: 2 }) : false;

          return {
            ...salon.toObject(),
            distance: distanceInKilometers,
            isFavorite: !!isFavorite,
          };
        })
      );

      distanceArray.sort((a, b) => a.distance - b.distance);
      salons = distanceArray;
    } else {
      salons = await Promise.all(
        salons.map(async (salon) => {
          const isFavorite = userId ? await Favorite.exists({ userId: userId, salonId: salon._id, type: 2 }) : false;

          return {
            ...salon.toObject(),
            isFavorite: !!isFavorite,
          };
        })
      );
    }

    console.log("Salon API - Final salons count:", salons.length);

    return res.status(200).json({ status: true, message: "Success", data: salons });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ status: false, error: error.message || "Internal Server Error" });
  }
};

exports.serviceBaseSalon = async (req, res) => {
  try {
    if (!req.query.serviceId) {
      return res.status(200).send({ status: false, message: "Oops Invalid Details" });
    }

    const serviceIds = req.query.serviceId.split(",");
    const experts = await Expert.find({
      serviceId: { $all: serviceIds },
      isDelete: false,
      isBlock: false,
    });

    const uniqueSalonIds = [...new Set(experts.map((expert) => expert.salonId.toString()))];

    const salons = await Promise.all(
      uniqueSalonIds.map(async (salonId) => {
        const salon = await Salon.findOne({ isDelete: false, _id: salonId });
        if (req.query.latitude && req.query.longitude) {
          const device1 = {
            latitude: parseFloat(req.query.latitude),
            longitude: parseFloat(req.query.longitude),
          };

          const device2 = {
            latitude: parseFloat(salon.locationCoordinates.latitude),
            longitude: parseFloat(salon.locationCoordinates.longitude),
          };

          const distanceInMeters = geolib.getDistance(device1, device2);

          const distanceInKilometers = distanceInMeters / 1000;
          console.log("distanceInMeters", distanceInMeters);
          console.log("distanceInKilometers", distanceInKilometers);

          return {
            _id: salon._id,
            name: salon.name,
            addressDetails: salon.addressDetails,
            image: salon.mainImage,
            mobile: salon.mobile,
            rating: salon.review,
            ratingCount: salon.reviewCount,
            distance: distanceInKilometers,
          };
        } else
          return {
            _id: salon._id,
            name: salon.name,
            addressDetails: salon.addressDetails,
            image: salon.mainImage,
            mobile: salon.mobile,
            rating: salon.review,
            ratingCount: salon.reviewCount,
          };
      })
    );
    return res.status(200).send({ status: true, data: salons });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ status: false, error: error.message || "Internal Server Error" });
  }
};

exports.salonData = async (req, res) => {
  try {
    const city = req.query.city ? req.query.city.trim() : null;

    console.log("Salon Data API - Received city:", city);
    console.log("Salon Data API - Query params:", req.query);

    // City is optional - don't block API if not provided
    // if (!city) {
    //   return res.status(200).json({
    //     status: false,
    //     message: "City is required in query parameters.",
    //   });
    // }

    if (!req.query.salonId) {
      return res.status(200).send({ status: false, message: "Invalid salon details." });
    }

    let salonId = req.query.salonId;
    
    // Check if it's a slug format (contains hyphens and ends with 6 hex characters)
    // If it's a full ObjectId (24 hex chars), we still accept it for API compatibility
    // But for web URLs, only slug format is used
    if (!/^[0-9a-fA-F]{24}$/.test(salonId)) {
      // It's a slug, extract short ID and resolve to full salon ID
      const parts = salonId.split("-");
      const shortId = parts[parts.length - 1];
      
      if (/^[0-9a-fA-F]{6,24}$/.test(shortId)) {
        const preferredSlug = parts.slice(0, -1).join("-");
        const fullSalonId = await findSalonByShortId(shortId, preferredSlug);
        if (fullSalonId) {
          salonId = fullSalonId;
        } else {
          return res.status(200).send({ status: false, message: "Salon Not Found" });
        }
      } else {
        return res.status(200).send({ status: false, message: "Invalid salon details." });
      }
    }

    // First, get the salon without populate to check if it exists
    const salon = await Salon.findOne({
      _id: salonId,
      isActive: true,
      isDelete: false,
    }).lean();

    const {
      isPubliclyVisible,
    } = require("../../services/salonAccountLifecycle.service");
    if (!salon || !isPubliclyVisible(salon)) {
      return res.status(404).send({
        status: false,
        message: "Salon Not Found",
      });
    }

    // Now populate services separately to handle errors better
    const salonWithServices = await Salon.findOne({
      _id: salonId,
      isActive: true,
      isDelete: false,
    }).populate({
      path: "serviceIds.id",
      match: { isDelete: false, status: true }, // Only populate active, non-deleted services
      populate: {
        path: "categoryId",
        select: "name nameEn nameFr namePt",
        match: { isDelete: false } // Only populate non-deleted categories
      }
    }).lean();

    // Use salonWithServices if available, otherwise fallback to salon
    const salonData = salonWithServices || salon;

    console.log("Salon Data API - Salon found:", salonData.name);
    console.log("Salon Data API - Total services in salon:", salonData.serviceIds?.length || 0);
    console.log("Salon Data API - Raw addressDetails:", JSON.stringify(salonData.addressDetails));
    console.log("Salon Data API - Raw mainImage:", salonData.mainImage);
    console.log("Salon Data API - Raw image array:", salonData.image);

    // Filter out services where the populated service (id) is null/undefined
    // This happens when service references are invalid (deleted services)
    // Preserve the original structure but ensure all fields are present
    let finalServices = (salonData.serviceIds || [])
      .filter(service => {
        // Keep service if id exists and is not null (valid service reference)
        // Also check if the service itself is not deleted and is active
        if (!service || !service.id) return false;
        // Check if service has _id and is not deleted
        if (!service.id._id || service.id.isDelete === true || service.id.status === false) return false;
        return true;
      })
      .map(service => {
        // Convert ObjectIds to strings for proper JSON serialization
        const serviceId = service.id;
        const categoryId = serviceId.categoryId;
        
        // Build the service object with all required fields, converting ObjectIds to strings
        const serviceObject = {
          _id: serviceId._id ? String(serviceId._id) : null,
          name: serviceId.name || "",
          nameEn: serviceId.nameEn || "",
          nameFr: serviceId.nameFr || "",
          namePt: serviceId.namePt || "",
          duration: serviceId.duration || 0,
          status: serviceId.status !== undefined ? serviceId.status : true,
          isDelete: serviceId.isDelete !== undefined ? serviceId.isDelete : false,
          image: serviceId.image || "",
          categoryId: categoryId ? (categoryId._id ? String(categoryId._id) : String(categoryId)) : null,
          createdAt: serviceId.createdAt ? serviceId.createdAt.toISOString() : null,
          updatedAt: serviceId.updatedAt ? serviceId.updatedAt.toISOString() : null,
        };
        
        // If categoryId is populated as an object, include category details
        if (categoryId && typeof categoryId === 'object' && categoryId._id) {
          serviceObject.categoryId = String(categoryId._id);
          // Optionally include category name if needed
          if (categoryId.name) {
            serviceObject.categoryName = categoryId.name;
          }
        }
        
        // Ensure all required fields are present with defaults
        return {
          id: serviceObject,
          price: service.price !== null && service.price !== undefined ? service.price : 0,
          allowCities: service.allowCities || [],
          _id: service._id ? String(service._id) : String(service.id._id)
        };
      });
    
    console.log("Salon Data API - Valid services (after filtering null):", finalServices.length);
    console.log("Salon Data API - Service names:", finalServices.map(s => s.id?.name));

    console.log("Salon Data API - Fetching products for salon ID:", salon._id.toString());
    console.log("Salon Data API - Salon ID type:", typeof salon._id);
    console.log("Salon Data API - Salon ID:", salon._id);
    
    const [reviews, experts, product] = await Promise.all([
      Review.find({ salonId: salon._id }).populate({
        path: "userId",
        select: "fname lname image _id",
      }),
      Expert.find({
        salonId: salon._id,
        isBlock: false,
        isDelete: false,
      }).select("fname lname image review reviewCount serviceId").populate({
        path: "serviceId",
        select: "name nameEn nameFr namePt duration categoryId image",
        populate: {
          path: "categoryId",
          select: "name nameEn nameFr namePt image"
        }
      }),
      Product.aggregate([
        { $match: { 
          createStatus: "Approved",
          salon: new mongoose.Types.ObjectId(salon._id)
        } },
        {
          $project: {
            salon: 1,
            productName: 1,
            productCode: 1,
            description: 1,
            price: 1,
            review: 1,
            mainImage: 1,
            images: 1,
            shippingCharges: 1,
            quantity: 1,
            sold: 1,
            isOutOfStock: 1,
            category: 1,
            rating: 1,
            createStatus: 1,
            updateStatus: 1,
            isBestSeller: 1,
            mrp: 1,
          },
        },
        { $sort: { createdAt: -1 } },
      ]),
    ]);

    console.log("Salon Data API - Products found:", product.length);
    console.log("Salon Data API - Product names:", product.map(p => p.productName));
    
    // Debug: Check if there are any products at all and their salon field
    const allProducts = await Product.find({ createStatus: "Approved" }).limit(5);
    console.log("Salon Data API - Sample products in database:", allProducts.map(p => ({
      productName: p.productName,
      salon: p.salon,
      salonType: typeof p.salon
    })));

    // Tax may be 0 in admin — still return the full salon payload.
    const tax = getPlatformTax();

    // salonData is already a plain object from lean(), create a copy for modification
    let salonResponseData = { ...salonData };
    
    // Replace serviceIds with filtered and formatted services
    salonResponseData.serviceIds = finalServices;
    
    // Ensure addressDetails is properly formatted (not null) with all required fields
    // Handle cases where addressDetails might be null, undefined, or have null fields
    if (!salonResponseData.addressDetails || 
        typeof salonResponseData.addressDetails !== 'object' || 
        salonResponseData.addressDetails === null ||
        Object.keys(salonResponseData.addressDetails).length === 0) {
      salonResponseData.addressDetails = {
        addressLine1: "",
        landMark: "",
        city: "",
        state: "",
        country: ""
      };
    } else {
      // Ensure all address fields exist, defaulting to empty string if null/undefined
      salonResponseData.addressDetails = {
        addressLine1: (salonResponseData.addressDetails.addressLine1 !== null && salonResponseData.addressDetails.addressLine1 !== undefined) ? String(salonResponseData.addressDetails.addressLine1) : "",
        landMark: (salonResponseData.addressDetails.landMark !== null && salonResponseData.addressDetails.landMark !== undefined) ? String(salonResponseData.addressDetails.landMark) : "",
        city: (salonResponseData.addressDetails.city !== null && salonResponseData.addressDetails.city !== undefined) ? String(salonResponseData.addressDetails.city) : "",
        state: (salonResponseData.addressDetails.state !== null && salonResponseData.addressDetails.state !== undefined) ? String(salonResponseData.addressDetails.state) : "",
        country: (salonResponseData.addressDetails.country !== null && salonResponseData.addressDetails.country !== undefined) ? String(salonResponseData.addressDetails.country) : ""
      };
    }
    
    // Ensure locationCoordinates is properly formatted
    if (!salonResponseData.locationCoordinates || 
        typeof salonResponseData.locationCoordinates !== 'object' || 
        salonResponseData.locationCoordinates === null) {
      salonResponseData.locationCoordinates = {
        latitude: "",
        longitude: ""
      };
    } else {
      salonResponseData.locationCoordinates = {
        latitude: (salonResponseData.locationCoordinates.latitude !== null && salonResponseData.locationCoordinates.latitude !== undefined) ? String(salonResponseData.locationCoordinates.latitude) : "",
        longitude: (salonResponseData.locationCoordinates.longitude !== null && salonResponseData.locationCoordinates.longitude !== undefined) ? String(salonResponseData.locationCoordinates.longitude) : ""
      };
    }
    
    // Ensure mainImage is always a string (not null)
    // Try multiple fallback options
    let mainImageValue = "";
    if (salonResponseData.mainImage && salonResponseData.mainImage !== null && salonResponseData.mainImage !== undefined) {
      mainImageValue = String(salonResponseData.mainImage);
    } else if (salonResponseData.heroImage && salonResponseData.heroImage !== null && salonResponseData.heroImage !== undefined) {
      mainImageValue = String(salonResponseData.heroImage);
    } else if (salonResponseData.image && Array.isArray(salonResponseData.image) && salonResponseData.image.length > 0) {
      // Find first non-null image in array
      const firstImage = salonResponseData.image.find(img => img && img !== null && img !== undefined && img !== "");
      mainImageValue = firstImage ? String(firstImage) : "";
    }
    salonResponseData.mainImage = mainImageValue;
    
    // Ensure image array is always present (not null) and filter out null/empty values
    if (Array.isArray(salonResponseData.image)) {
      salonResponseData.image = salonResponseData.image.filter(img => img && img !== null && img !== undefined && img !== "");
    } else {
      salonResponseData.image = [];
    }
    
    // Add distance if coordinates are provided
    if (req.query.latitude && req.query.longitude) {
      const device1 = {
        latitude: parseFloat(req.query.latitude),
        longitude: parseFloat(req.query.longitude),
      };
      const device2 = {
        latitude: parseFloat(salonResponseData.locationCoordinates.latitude || 0),
        longitude: parseFloat(salonResponseData.locationCoordinates.longitude || 0),
      };
      
      if (device2.latitude && device2.longitude) {
        const distanceInKilometers = geolib.getDistance(device1, device2) / 1000;
        salonResponseData.distance = distanceInKilometers;
      }
    }

    // Convert all ObjectIds to strings for proper JSON serialization
    // This is critical for the Flutter app to parse the response correctly
    const salonResponse = {
      ...salonResponseData,
      _id: salonResponseData._id ? String(salonResponseData._id) : null,
      serviceIds: finalServices, // Ensure services are included
      addressDetails: salonResponseData.addressDetails, // Ensure addressDetails is included
      locationCoordinates: salonResponseData.locationCoordinates, // Ensure locationCoordinates is included
      mainImage: salonResponseData.mainImage, // Ensure mainImage is included
      image: salonResponseData.image, // Ensure image array is included
    };
    
    // Convert experts ObjectIds to strings
    // Experts are already populated, so we need to handle them carefully
    const expertsData = (experts || []).map(expert => {
      const expertObj = expert.toObject ? expert.toObject() : expert;
      // Handle serviceId - it might be an array of service objects or ObjectIds
      let serviceIdArray = [];
      if (Array.isArray(expertObj.serviceId)) {
        serviceIdArray = expertObj.serviceId.map(sid => {
          if (typeof sid === 'object' && sid._id) {
            return String(sid._id);
          }
          return String(sid);
        });
      } else if (expertObj.serviceId) {
        serviceIdArray = [String(expertObj.serviceId)];
      }
      
      return {
        ...expertObj,
        _id: expertObj._id ? String(expertObj._id) : null,
        salonId: expertObj.salonId ? String(expertObj.salonId) : null,
        serviceId: serviceIdArray,
        userId: expertObj.userId ? String(expertObj.userId) : null,
      };
    });
    
    // Convert reviews ObjectIds to strings
    const reviewsData = (reviews || []).map(review => {
      const reviewObj = review.toObject ? review.toObject() : review;
      const userIdObj = reviewObj.userId;
      let userId = null;
      if (userIdObj && typeof userIdObj === "object") {
        userId = {
          _id: userIdObj._id ? String(userIdObj._id) : null,
          fname: userIdObj.fname || "",
          lname: userIdObj.lname || "",
          image: userIdObj.image || "",
        };
      } else if (userIdObj) {
        userId = String(userIdObj);
      }
      return {
        ...reviewObj,
        _id: reviewObj._id ? String(reviewObj._id) : null,
        salonId: reviewObj.salonId ? String(reviewObj.salonId) : null,
        userId,
        expertId: reviewObj.expertId ? String(reviewObj.expertId) : null,
      };
    });
    
    // Convert products ObjectIds to strings
    const productsData = (product || []).map(prod => {
      return {
        ...prod,
        _id: prod._id ? String(prod._id) : null,
        salon: prod.salon ? String(prod.salon) : null,
        category: prod.category ? String(prod.category) : null,
      };
    });

    // Ensure all required fields are present in the response
    const { salonPaymentOptions } = require("../../services/stripeConnect.service");
    salonResponse.paymentOptions = salonPaymentOptions(salon);
    delete salonResponse.stripeConnect;

    const responseData = {
      status: true,
      message: "Success",
      salon: salonResponse,
      product: productsData,
      reviews: reviewsData,
      experts: expertsData,
      tax: tax,
    };

    console.log("Salon Data API - Final response - Services count:", responseData.salon.serviceIds.length);
    console.log("Salon Data API - Final response - Experts count:", responseData.experts.length);
    console.log("Salon Data API - Final response - Products count:", responseData.product.length);
    console.log("Salon Data API - Address Details:", JSON.stringify(responseData.salon.addressDetails));
    console.log("Salon Data API - Main Image:", responseData.salon.mainImage);
    console.log("Salon Data API - Image Array Length:", responseData.salon.image?.length || 0);
    console.log("Salon Data API - Salon _id:", responseData.salon._id);
    console.log("Salon Data API - Service IDs in response:", JSON.stringify(responseData.salon.serviceIds.map(s => ({ 
      serviceId: s.id?._id, 
      serviceName: s.id?.name,
      price: s.price,
      categoryId: s.id?.categoryId
    })), null, 2));
    console.log("Salon Data API - First service structure:", JSON.stringify(responseData.salon.serviceIds[0], null, 2));

    // Final validation - ensure critical fields are not null
    if (!responseData.salon.addressDetails || 
        responseData.salon.addressDetails.addressLine1 === null ||
        responseData.salon.addressDetails.city === null) {
      console.warn("Salon Data API - WARNING: Address details still contain null values!");
    }
    
    // Validate service structure
    if (responseData.salon.serviceIds.length > 0) {
      const firstService = responseData.salon.serviceIds[0];
      if (!firstService.id || !firstService.id._id) {
        console.error("Salon Data API - ERROR: Service structure is invalid! Service:", JSON.stringify(firstService, null, 2));
      }
    }

    return res.status(200).json(responseData);
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      status: false,
      error: error.message || "Internal Server Error",
    });
  }
};

// Get salon share URL
exports.getSalonShareUrl = async (req, res) => {
  try {
    if (!req.query.salonId) {
      return res.status(200).json({
        status: false,
        message: "Salon ID is required",
      });
    }

    const salon = await Salon.findOne({
      _id: req.query.salonId,
      isActive: true,
      isDelete: false,
    });

    if (!salon) {
      return res.status(200).json({
        status: false,
        message: "Salon not found",
      });
    }

    // Generate slug from salon name + unique short id when 6-char prefixes collide
    const slug = generateSlug(salon.name);
    const shortId = await canonicalSalonShortId(salon._id);
    const slugWithId = `${slug}-${shortId}`;

    // Ensure baseURL doesn't have trailing slash to avoid double slashes
    const baseURL = (process.env.baseURL || "https://skedisy.com").replace(/\/+$/, '');
    const shareUrl = `${baseURL}/salon/${slugWithId}`;
    
    return res.status(200).json({
      status: true,
      message: "Share URL generated successfully",
      shareUrl: shareUrl,
      salonId: salon._id,
      salonName: salon.name,
    });
  } catch (error) {
    console.error("[Share URL] Error:", error);
    return res.status(500).json({
      status: false,
      error: error.message || "Internal Server Error",
    });
  }
};

// Serve salon web page with Open Graph and App Links meta tags
exports.serveSalonWebPage = async (req, res) => {
  try {
    const slugWithId = req.params.slugWithId;

    if (!slugWithId) {
      return res.status(404).send("Salon not found");
    }

    // Skip if it's a known API route or static file path
    const excludedPaths = ['admin', 'user', 'salon', 'api', '.well-known', 'favicon.ico', 'robots.txt'];
    if (excludedPaths.includes(slugWithId.toLowerCase())) {
      return res.status(404).send("Not found");
    }

    // New format: slug with short ID (e.g., "coiffure-beaute-brasil-6885e2")
    // Short ID: 6 hex by default, up to 10 when 6-char prefixes collide
    const parts = slugWithId.split("-");
    const shortId = parts[parts.length - 1];
    const preferredSlug = parts.slice(0, -1).join("-");

    if (!/^[0-9a-fA-F]{6,24}$/.test(shortId)) {
      return res.status(404).send("Salon not found");
    }

    const fullSalonId = await findSalonByShortId(shortId, preferredSlug);
    
    if (!fullSalonId) {
      return res.status(404).send("Salon not found");
    }

    // Canonical redirect before heavy populate (wrong slug / short 6-char id / serviceId-only stay below)
    const salonMeta = await Salon.findOne({
      _id: fullSalonId,
      isActive: true,
      isDelete: false,
    })
      .select("name")
      .lean();
    if (!salonMeta) {
      return res.status(404).send("Salon not found");
    }
    const baseURLEarly = (process.env.baseURL || "https://skedisy.com").replace(
      /\/+$/,
      ""
    );
    const canonSlug = generateSlug(salonMeta.name);
    const canonShort = await canonicalSalonShortId(fullSalonId);
    const canonPath = `/salon/${canonSlug}-${canonShort}`;
    if (`/salon/${slugWithId}`.toLowerCase() !== canonPath.toLowerCase()) {
      const keep = [];
      if (req.query.lang) keep.push(`lang=${encodeURIComponent(String(req.query.lang))}`);
      if (req.query.language) {
        keep.push(`language=${encodeURIComponent(String(req.query.language))}`);
      }
      // Keep service deep-link for UX; Google already consolidates via canonical
      if (req.query.serviceId) {
        keep.push(`serviceId=${encodeURIComponent(String(req.query.serviceId))}`);
      }
      const qs = keep.length ? `?${keep.join("&")}` : "";
      return res.redirect(301, `${baseURLEarly}${canonPath}${qs}`);
    }
    
    const salon = await Salon.findOne({
      _id: fullSalonId,
      isActive: true,
      isDelete: false,
    }).populate({
      path: "serviceIds.id",
      populate: {
        path: "categoryId",
        select: "name nameEn nameFr namePt image"
      }
    });

    if (!salon) {
      return res.status(404).send("Salon not found");
    }

    const pageLang = resolveLang(req.query.lang || req.query.language);
    const copy = getWebCopy(pageLang);

    // Fetch additional data: products, experts, reviews with expert info
    const linkedProductIdSet = new Set();
    (salon.serviceIds || []).forEach((entry) => {
      const ids = entry?.detailCard?.recommendedProductIds;
      if (Array.isArray(ids)) {
        ids.forEach((id) => {
          if (id) linkedProductIdSet.add(String(id));
        });
      }
    });
    const linkedProductIds = [...linkedProductIdSet]
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const [products, linkedProducts, experts, reviews, serviceRatingRows] = await Promise.all([
      Product.find({
        salon: salon._id,
        createStatus: "Approved",
        isDelete: { $ne: true },
      })
        .select("productName description price mainImage review rating _id isOutOfStock")
        .limit(10)
        .lean(),
      linkedProductIds.length
        ? Product.find({
            _id: { $in: linkedProductIds },
            salon: salon._id,
            createStatus: "Approved",
            isDelete: { $ne: true },
          })
            .select("productName description price mainImage review rating _id isOutOfStock")
            .lean()
        : Promise.resolve([]),
      Expert.find({
        salonId: salon._id,
        isBlock: false,
        isDelete: false,
      })
        .select("fname lname image review reviewCount serviceId")
        .limit(24)
        .lean(),
      Review.find({ salonId: salon._id })
        .populate({
          path: "userId",
          select: "fname lname image",
        })
        .populate({
          path: "expertId",
          select: "fname lname image",
        })
        .sort({ createdAt: -1 })
        .limit(20),
      Review.aggregate([
        {
          $match: {
            salonId: salon._id,
            rating: { $gt: 0 },
            bookingId: { $ne: null },
          },
        },
        {
          $lookup: {
            from: "bookings",
            localField: "bookingId",
            foreignField: "_id",
            as: "booking",
          },
        },
        { $unwind: "$booking" },
        { $unwind: "$booking.serviceId" },
        {
          $group: {
            _id: "$booking.serviceId",
            review: { $avg: "$rating" },
            reviewCount: { $sum: 1 },
          },
        },
      ]),
    ]);

    const serviceRatingMap = new Map(
      (serviceRatingRows || []).map((row) => [
        String(row._id),
        {
          review: Number(row.review) || 0,
          reviewCount: Number(row.reviewCount) || 0,
        },
      ])
    );

    // Generate slug + short id (10 chars if several salons share the same 6-char prefix)
    const salonSlug = generateSlug(salon.name);
    const salonShortId = await canonicalSalonShortId(salon._id);
    const salonSlugWithId = `${salonSlug}-${salonShortId}`;

    // Ensure baseURL doesn't have trailing slash to avoid double slashes
    const baseURL = (process.env.baseURL || "https://skedisy.com").replace(/\/+$/, '');
    const shareUrl = `${baseURL}/salon/${salonSlugWithId}`;
    // Use heroImage if available, otherwise fallback to mainImage or first image
    const salonImage = salon.heroImage || salon.mainImage || (salon.image && salon.image.length > 0 ? salon.image[0] : "");
    const salonName = salon.name || "Salon";
    const salonDescription = salon.about || copy.defaultSalonDesc(salonName);
    // Get value proposition data
    const valueProposition = salon.valueProposition || {};
    const valuePropTitle = valueProposition.title || copy.defaultHeroTitle(salonName);
    const valuePropDescription = valueProposition.description || "";
    const valuePropFeatures = valueProposition.features || [];
    const salonAddress = salon.addressDetails 
      ? `${salon.addressDetails.addressLine1}, ${salon.addressDetails.city || ""}, ${salon.addressDetails.country || ""}`.replace(/,\s*,/g, ',').replace(/^,|,$/g, '')
      : "";
    const salonMobile = salon.mobile || "";
    const salonRating = salon.review || 0;
    const salonReviewCount = salon.reviewCount || 0;

    // Android package name and iOS bundle ID
    const androidPackage = process.env.ANDROID_PACKAGE_NAME || "com.skedisy.customer";
    const iosBundleId = process.env.IOS_BUNDLE_ID || "com.skedisy.customer";
    const iosAppStoreId = process.env.IOS_APP_STORE_ID || "";
    const deepLinkScheme = process.env.APP_DEEP_LINK_SCHEME || "slotify";
    const deepLink = `${deepLinkScheme}://salon/${salon._id}`;
    const currency = global.settingJSON?.currencySymbol || "$";

    // Build HTML sections
    // Opening Hours — compact for booking aside
    let openingHoursInner = "";
    if (salon.salonTime && salon.salonTime.length > 0) {
      openingHoursInner = salon.salonTime
        .map((time) => formatSalonHoursItemHtml(time, pageLang, copy))
        .join("");
    }
    // Keep empty string for legacy section (hours move into booking card)
    const openingHoursHtml = "";

    const bookingServices = [];
    const categoryMap = new Map();
    const linkedProductById = new Map(
      (linkedProducts || []).map((p) => [String(p._id), p])
    );
    if (salon.serviceIds && salon.serviceIds.length > 0) {
      salon.serviceIds.forEach((service) => {
        if (!service.id || !service.id._id) return;
        const cat = service.id.categoryId;
        const categoryId = cat?._id?.toString() || "other";
        const categoryName =
          getTranslatedCategoryName(cat, pageLang) || copy.otherServices;
        if (!categoryMap.has(categoryId)) {
          categoryMap.set(categoryId, { id: categoryId, name: categoryName });
        }
        const afro = service.afroConfig || null;
        const depositPct =
          service.detailCard?.depositPercent != null
            ? Number(service.detailCard.depositPercent)
            : afro?.depositPolicy?.enabled
              ? Number(afro.depositPolicy.value) || 0
              : null;
        const svcId = String(service.id._id);
        const hasSvcRating = serviceRatingMap.has(svcId);
        const svcRating = serviceRatingMap.get(svcId) || {};
        const resolvedCard = resolveDetailCardPrep(
          service.id.name || "",
          categoryName,
          service.detailCard || null
        );
        const recommendedProducts = (
          Array.isArray(resolvedCard.recommendedProductIds)
            ? resolvedCard.recommendedProductIds
            : []
        )
          .map((id) => linkedProductById.get(String(id)))
          .filter(Boolean)
          .map((p) => ({
            id: String(p._id),
            name: p.productName || "Product",
            price: p.price || 0,
            image: p.mainImage || "",
            isOutOfStock: Boolean(p.isOutOfStock),
          }));
        bookingServices.push({
          id: svcId,
          name: service.id.name || "Service",
          price: service.price || 0,
          duration: service.id.duration || 0,
          categoryId,
          categoryName,
          detailCard: {
            ...resolvedCard,
            recommendedProductIds: recommendedProducts.map((p) => p.id),
          },
          recommendedProducts,
          depositPercent: depositPct,
          // Per-service from booking reviews; fallback to salon rating (same badge style)
          review: hasSvcRating
            ? svcRating.review || 0
            : Number(salon.review) || 0,
          reviewCount: hasSvcRating
            ? svcRating.reviewCount || 0
            : Number(salon.reviewCount) || 0,
        });
      });
    }
    const bookingCategories = Array.from(categoryMap.values());
    const bookingExperts = (experts || []).map((expert) => ({
      id: String(expert._id),
      name: `${expert.fname || ""} ${expert.lname || ""}`.trim(),
      image: expert.image || "",
      review: expert.review || 0,
      reviewCount: expert.reviewCount || 0,
      serviceIds: (expert.serviceId || []).map((id) => String(id)),
    }));
    const salonProductsMap = new Map();
    [...(products || []), ...(linkedProducts || [])].forEach((product) => {
      if (!product?._id) return;
      salonProductsMap.set(String(product._id), {
        id: String(product._id),
        name: product.productName || "Product",
        price: product.price || 0,
        image: product.mainImage || "",
        description: product.description || "",
        isOutOfStock: Boolean(product.isOutOfStock),
      });
    });
    const salonProducts = Array.from(salonProductsMap.values());

    let servicesHtml = "";
    if (bookingServices.length > 0) {
      servicesHtml = `<div class="section sq-salon-services-block">
        <h3 class="section-title">${copy.selectServices || copy.services}</h3>
        <div class="sq-service-tabs" id="salonServiceTabs" role="tablist"></div>
        <div class="sq-booking-services-summary sq-booking-services-summary--hidden" id="salonServicesSummary" aria-live="polite"></div>
        <div class="sq-services-list" id="salonServicesGrid"></div>
            </div>`;
    } else {
      servicesHtml = `<div class="section"><h3 class="section-title">${copy.services}</h3><p class="empty-state">${copy.noServices}</p></div>`;
    }

    // Products Section
    let productsHtml = '';
    if (products && products.length > 0) {
      productsHtml = products
        .map((product) => {
          const productName = (product.productName || "Product").replace(
            /"/g,
            "&quot;"
          );
          const productImage = product.mainImage || "";
        const productPrice = product.price || 0;
          const imageHtml = productImage
            ? `<img src="${productImage}" alt="${productName}" class="sq-product-card__img" loading="lazy" onerror="this.style.display='none'">`
            : `<div class="sq-product-card__placeholder">${productName.charAt(0).toUpperCase()}</div>`;
          return `<button type="button" class="sq-product-card" data-product-id="${product._id}" aria-label="${productName}">
        <div class="sq-product-card__thumb">${imageHtml}</div>
        <div class="sq-product-card__body">
          <span class="sq-product-card__name">${productName}</span>
          <span class="sq-product-card__price">${currency}${productPrice}</span>
        </div>
      </button>`;
        })
        .join("");
      productsHtml = `<div class="section sq-salon-products-block"><h3 class="section-title">${copy.products}</h3><div class="sq-products-row">${productsHtml}</div></div>`;
    } else {
      productsHtml = `<div class="section"><h3 class="section-title">${copy.products}</h3><p class="empty-state">${copy.noProducts}</p></div>`;
    }

    let staffHtml = "";
    if (bookingExperts.length > 0) {
      staffHtml = `<div class="section sq-salon-experts-block">
        <h3 class="section-title">${copy.salonExpertsTitle}</h3>
        <div class="sq-experts-row" id="salonExpertsRow"></div>
      </div>`;
    } else {
      staffHtml = `<div class="section"><h3 class="section-title">${copy.salonExpertsTitle}</h3><p class="empty-state">${copy.noStaff}</p></div>`;
    }

    // Reviews Section - Show expert/staff info
    let reviewsHtml = '';
    if (reviews && reviews.length > 0) {
      reviewsHtml = reviews.map(review => {
        const userFname = (review.userId?.fname || '').replace(/"/g, '&quot;');
        const userLname = (review.userId?.lname || '').replace(/"/g, '&quot;');
        const userName = `${userFname} ${userLname}`.trim() || copy.anonymous;
        const userImage = review.userId?.image || '';
        const reviewRating = review.rating || 0;
        const reviewComment = ((review.review || review.comment || review.message || '').replace(/"/g, '&quot;').replace(/\n/g, '<br>'));
        
        // Expert/Staff information
        const expertFname = (review.expertId?.fname || '').replace(/"/g, '&quot;');
        const expertLname = (review.expertId?.lname || '').replace(/"/g, '&quot;');
        const expertName = `${expertFname} ${expertLname}`.trim();
        const expertInfo = expertName ? `<div class="review-expert">👤 ${copy.withExpert} ${expertName}</div>` : '';
        
        const imageHtml = userImage ? `<img src="${userImage}" alt="${userName}" class="review-avatar" onerror="this.style.display='none'">` : `<div class="review-avatar">${userName.charAt(0).toUpperCase()}</div>`;
        const ratingHtml = reviewRating > 0 ? `<div class="review-rating">${'⭐'.repeat(Math.round(reviewRating))} ${reviewRating.toFixed(1)}</div>` : '';
        const commentHtml = reviewComment ? `<div class="review-text">${reviewComment}</div>` : '';
        return `<div class="review-item"><div class="review-header">${imageHtml}<div class="review-info"><div class="review-name">${userName}</div>${ratingHtml}${expertInfo}</div></div>${commentHtml}</div>`;
      }).join('');
      reviewsHtml = `<div class="section"><h3 class="section-title">${copy.reviews}</h3><div class="reviews-container">${reviewsHtml}</div></div>`;
    } else {
      reviewsHtml = `<div class="section"><h3 class="section-title">${copy.reviews}</h3><p class="empty-state">${copy.noReviews}</p></div>`;
    }

    // Rating badge HTML
    const ratingBadgeHtml = salonRating > 0 ? `<div class="rating-badge"><span class="rating-stars">⭐</span><span>${salonRating.toFixed(1)} (${salonReviewCount} ${copy.reviewsCount})</span></div>` : '';

    const esc = (s) =>
      String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

    const serviceNameById = Object.fromEntries(
      bookingServices.map((s) => [String(s.id), s.name])
    );
    const rawPackages =
      salon.servicePackages ||
      (typeof salon.get === "function" ? salon.get("servicePackages") : null) ||
      [];
    const knownServiceIds = new Set(
      bookingServices.map((s) => String(s.id)).filter(Boolean)
    );
    const beautyPacks = (Array.isArray(rawPackages) ? rawPackages : [])
      .map((p) => (p && typeof p.toObject === "function" ? p.toObject() : p))
      .filter((p) => p && p.active !== false)
      .map((pack) => {
        const validServiceIds = (Array.isArray(pack.serviceIds) ? pack.serviceIds : [])
          .map((id) => String(id))
          .filter((id) => knownServiceIds.has(id));
        return { ...pack, serviceIds: validServiceIds };
      })
      // Pack réservable = au moins 1 prestation existante du salon
      .filter((pack) => Array.isArray(pack.serviceIds) && pack.serviceIds.length > 0)
      .slice(0, 12);
    const showBeautyPacksTab = beautyPacks.length > 0;
    const bookPackLabel =
      copy.serviceTapToSelect || copy.bookPack || copy.bookNow || "Sélectionner";
    let beautyPacksHtml = "";
    if (showBeautyPacksTab) {
      beautyPacksHtml = `<div class="section sq-salon-beauty-packs" id="salonBeautyPacks">
        <h3 class="section-title">${esc(copy.beautyPacks || "Pack beauté")}</h3>
        <p class="sq-salon-beauty-packs__lead">${esc(
          copy.beautyPacksLead ||
            "Sélectionnez un pack pour pré-remplir les prestations incluses, puis réservez."
        )}</p>
        <div class="sq-services-list" id="salonBeautyPacksList">
          ${beautyPacks
            .map((pack) => {
              const svcNames = (Array.isArray(pack.serviceIds) ? pack.serviceIds : [])
                .map((id) => serviceNameById[String(id)])
                .filter(Boolean);
              const extras = Array.isArray(pack.extras)
                ? pack.extras.map((x) => String(x || "").trim()).filter(Boolean)
                : [];
              const visitCount = Number(pack.visitCount) || 0;
              const metaParts = [];
              if (pack.priceHint) metaParts.push(String(pack.priceHint));
              if (visitCount > 0) {
                metaParts.push(
                  `${visitCount} visite${visitCount > 1 ? "s" : ""}`
                );
              }
              metaParts.push(
                `${svcNames.length} prestation${svcNames.length > 1 ? "s" : ""}`
              );
              const included = [...svcNames, ...extras];
              const infoLine = included.length
                ? included.join(" · ")
                : pack.description || "";
              const packId = esc(pack.id || "");
              return `<button type="button" class="sq-service-card sq-service-card--pack" role="listitem" data-pack-id="${packId}" data-pack-book aria-pressed="false" aria-label="${esc(
                bookPackLabel
              )} — ${esc(pack.name || "Pack beauté")}">
                <span class="sq-service-card__name">${esc(pack.name || "Pack beauté")}</span>
                ${
                  metaParts.length
                    ? `<span class="sq-service-card__meta">${esc(metaParts.join(" · "))}</span>`
                    : ""
                }
                ${
                  infoLine
                    ? `<span class="sq-service-card__info">${esc(infoLine)}</span>`
                    : ""
                }
                <span class="sq-service-card__state">${esc(bookPackLabel)}</span>
              </button>`;
            })
            .join("")}
        </div>
      </div>`;
    }

    const avatarUrl = salon.mainImage || salonImage || "";
    const realizationUrls = [];
    const pushUrl = (u) => {
      if (!u || typeof u !== "string") return;
      const t = u.trim();
      if (!t || realizationUrls.includes(t)) return;
      realizationUrls.push(t);
    };
    (salon.image || []).forEach(pushUrl);
    pushUrl(salon.heroImage);
    pushUrl(salon.mainImage);
    if (!realizationUrls.length && salonImage) pushUrl(salonImage);

    const mosaicHtml = realizationUrls.length
      ? `<div class="sq-salon-detail__mosaic${
          realizationUrls.length === 1 ? " sq-salon-detail__mosaic--single" : ""
        }" data-mosaic-count="${realizationUrls.length}">
          ${realizationUrls
            .slice(0, 5)
            .map(
              (url, i) =>
                `<button type="button" class="sq-salon-detail__mosaic-shot${
                  i === 0 ? " is-active" : ""
                }" data-mosaic-index="${i}" aria-label="Photo ${i + 1}">
                  <img src="${esc(url)}" alt="" loading="${i === 0 ? "eager" : "lazy"}">
                </button>`
            )
            .join("")}
          ${
            realizationUrls.length > 1
              ? `<button type="button" class="sq-salon-detail__mosaic-nav sq-salon-detail__mosaic-nav--prev" data-mosaic-prev aria-label="Previous">‹</button>
                 <button type="button" class="sq-salon-detail__mosaic-nav sq-salon-detail__mosaic-nav--next" data-mosaic-next aria-label="Next">›</button>
                 <div class="sq-salon-detail__mosaic-dots">${realizationUrls
                   .slice(0, 5)
                   .map(
                     (_, i) =>
                       `<span class="sq-salon-detail__mosaic-dot${
                         i === 0 ? " is-active" : ""
                       }" data-mosaic-dot="${i}"></span>`
                   )
                   .join("")}</div>`
              : ""
          }
        </div>`
      : `<div class="sq-salon-detail__mosaic sq-salon-detail__mosaic--placeholder" aria-hidden="true"></div>`;

    const salonCoverHtml = `<div class="sq-salon-detail__cover-wrap">
      <a href="${baseURL}/" class="sq-salon-detail__back" id="salonDetailBack" aria-label="${esc(copy.back || "Retour")}">
        <i class="fas fa-chevron-left" aria-hidden="true"></i>
      </a>
      ${mosaicHtml}
    </div>`;

    const salonRatingBlock = ratingBadgeHtml
      ? `<div class="sq-salon-detail__rating">${ratingBadgeHtml}</div>`
      : "";
    const salonAddressBlock = salonAddress
      ? `<p class="sq-salon-detail__address"><i class="fas fa-map-marker-alt" aria-hidden="true"></i> ${esc(salonAddress)}</p>`
      : "";

    const avatarHtml = avatarUrl
      ? `<img src="${esc(avatarUrl)}" alt="" class="sq-salon-detail__avatar-img" loading="eager" onerror="this.parentElement.classList.add('sq-salon-detail__avatar--fallback')">`
      : `<span class="sq-salon-detail__avatar-fallback">${esc((salonName || "?").charAt(0))}</span>`;

    const policy = salon.cancellationPolicy || {};
    const policyEnabled = Boolean(policy.enabled);
    const policyHtml = policyEnabled
      ? `<div class="sq-salon-detail__policy">
            <h4 class="sq-salon-detail__policy-title">${esc(copy.noShowPolicyTitle || "No-Show / Late Cancellation")}</h4>
            <ul class="sq-salon-detail__policy-list">
              <li>${esc(
                (copy.freeCancelHint || "Free cancel until __H__h before")
                  .split("__H__")
                  .join(String(policy.freeCancelHours ?? 24))
              )}</li>
              <li>${esc(
                (copy.lateCancelHint || "Late cancel: __P__%")
                  .split("__P__")
                  .join(String(policy.lateCancelPercent ?? 50))
              )}</li>
              <li>${esc(
                (copy.noShowHint || "No-show: __P__%")
                  .split("__P__")
                  .join(String(policy.noShowPercent ?? 100))
              )}</li>
              <li>${esc(
                (copy.lateArrivalHint || "Retard toléré : __M__ min")
                  .split("__M__")
                  .join(String(policy.lateArrivalMinutes ?? 15))
              )}</li>
            </ul>
          </div>`
      : "";

    const hoursBlock = openingHoursInner
      ? `<div class="sq-salon-detail__hours"><h4>${esc(copy.openingHours)}</h4><div class="hours-grid hours-grid--compact">${openingHoursInner}</div></div>`
      : "";

    const afroFlowEnabled = !!salon.afroProjectFlowEnabled;
    const salonInstagram = String(salon.instagramUrl || "").trim();
    const salonFacebook = String(salon.facebookUrl || "").trim();
    const salonTiktok = String(salon.tiktokUrl || "").trim();
    const messagingOn = salon.messagingEnabled !== false;

    const socialHandleFromUrl = (rawUrl, platform) => {
      const raw = String(rawUrl || "").trim();
      if (!raw) return "";
      try {
        const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        const u = new URL(href);
        const parts = u.pathname.split("/").filter(Boolean);
        if (platform === "instagram") {
          const h = (parts[0] || "").replace(/^@/, "");
          return h && !["p", "reel", "stories", "explore"].includes(h.toLowerCase())
            ? h
            : "";
        }
        if (platform === "tiktok") {
          const h = (parts[0] || "").replace(/^@/, "");
          return h && !["video", "tag", "music"].includes(h.toLowerCase()) ? h : "";
        }
        if (platform === "facebook") {
          const id = u.searchParams.get("id");
          if (id) return id;
          const skip = new Set(["profile.php", "people", "pages", "watch", "share"]);
          const h = parts.find((p) => !skip.has(p.toLowerCase()));
          return h || "";
        }
      } catch (_) {
        /* ignore */
      }
      return "";
    };

    const igHandle = socialHandleFromUrl(salonInstagram, "instagram");
    const ttHandle = socialHandleFromUrl(salonTiktok, "tiktok");
    const fbHandle = socialHandleFromUrl(salonFacebook, "facebook");

    const socialLinks = [
      salonInstagram
        ? `<a class="sq-salon-social-btn sq-salon-social-btn--ig" href="${esc(
            salonInstagram
          )}" target="_blank" rel="noopener noreferrer" aria-label="${esc(
            copy.instagramSalon || "Instagram"
          )}" title="${esc(copy.instagramSalon || "Instagram")}">
              <i class="fab fa-instagram" aria-hidden="true"></i>
            </a>`
        : "",
      salonFacebook
        ? `<a class="sq-salon-social-btn sq-salon-social-btn--fb" href="${esc(
            salonFacebook
          )}" target="_blank" rel="noopener noreferrer" aria-label="${esc(
            copy.facebookSalon || "Facebook"
          )}" title="${esc(copy.facebookSalon || "Facebook")}">
              <i class="fab fa-facebook-f" aria-hidden="true"></i>
            </a>`
        : "",
      salonTiktok
        ? `<a class="sq-salon-social-btn sq-salon-social-btn--tt" href="${esc(
            salonTiktok
          )}" target="_blank" rel="noopener noreferrer" aria-label="${esc(
            copy.tiktokSalon || "TikTok"
          )}" title="${esc(copy.tiktokSalon || "TikTok")}">
              <i class="fab fa-tiktok" aria-hidden="true"></i>
            </a>`
        : "",
    ]
      .filter(Boolean)
      .join("");

    // Adencer-style account chips under salon name
    const socialAccountChips = [
      salonInstagram
        ? `<a class="sq-salon-account-chip sq-salon-account-chip--ig" href="${esc(
            salonInstagram
          )}" target="_blank" rel="noopener noreferrer" aria-label="${esc(
            copy.instagramSalon || "Instagram"
          )}${igHandle ? ` @${igHandle}` : ""}">
            <i class="fab fa-instagram" aria-hidden="true"></i>
            <span>${esc(igHandle ? `@${igHandle}` : copy.instagramSalon || "Instagram")}</span>
          </a>`
        : "",
      salonTiktok
        ? `<a class="sq-salon-account-chip sq-salon-account-chip--tt" href="${esc(
            salonTiktok
          )}" target="_blank" rel="noopener noreferrer" aria-label="${esc(
            copy.tiktokSalon || "TikTok"
          )}${ttHandle ? ` @${ttHandle}` : ""}">
            <i class="fab fa-tiktok" aria-hidden="true"></i>
            <span>${esc(ttHandle ? `@${ttHandle}` : copy.tiktokSalon || "TikTok")}</span>
          </a>`
        : "",
      salonFacebook
        ? `<a class="sq-salon-account-chip sq-salon-account-chip--fb" href="${esc(
            salonFacebook
          )}" target="_blank" rel="noopener noreferrer" aria-label="${esc(
            copy.facebookSalon || "Facebook"
          )}${fbHandle ? ` ${fbHandle}` : ""}">
            <i class="fab fa-facebook-f" aria-hidden="true"></i>
            <span>${esc(fbHandle || copy.facebookSalon || "Facebook")}</span>
          </a>`
        : "",
    ]
      .filter(Boolean)
      .join("");

    const socialAccountsUnderNameHtml = socialAccountChips
      ? `<div class="sq-salon-detail__socials" aria-label="${esc(
          pageLang === "fr" ? "Réseaux du salon" : "Salon social accounts"
        )}">${socialAccountChips}</div>`
      : "";

    const contactActionsHtml = `<div class="sq-salon-contact-actions">
      ${
        messagingOn
          ? `<button type="button" class="sq-salon-contact-btn sq-salon-contact-btn--message" onclick="window.SalonMessaging && SalonMessaging.open()">
              <i class="fas fa-comment"></i> ${esc(copy.messageSalon || "Message")}
            </button>`
          : ""
      }
      ${
        socialLinks
          ? `<div class="sq-salon-social-links">${socialLinks}</div>`
          : ""
      }
    </div>`;

    const cityPart = [salon.addressDetails?.city, salon.addressDetails?.landMark]
      .filter(Boolean)
      .join(" ");
    const aboutTeaser = cityPart
      ? `${salonName} — Coiffure afro à ${cityPart}`
      : salonDescription || copy.defaultSalonDesc(salonName);

    const offerServiceOptions = bookingServices
      .map(
        (s) =>
          `<option value="${esc(String(s.id))}" data-price="${esc(
            String(s.price != null ? s.price : "")
          )}">${esc(s.name)}${
            s.price != null ? ` — ${esc(String(currency))}${esc(String(s.price))}` : ""
          }</option>`
      )
      .join("");

    // Aside desktop : Réserver → Faire une offre → À propos → horaires
    const bookingCardHtml = `<div class="booking-card sq-salon-detail__book-card">
                            <h3>${copy.bookingCardTitle}</h3>
                            <div class="sq-booking-services-summary sq-booking-services-summary--hidden sq-booking-services-summary--aside" id="salonBookingAsideSummary" aria-live="polite"></div>
                            <button type="button" onclick="window.SalonBooking && SalonBooking.open()" class="open-app-btn" id="salonAsideBookBtn">
                                <span class="open-app-btn__label"><i class="fas fa-calendar-check"></i> ${copy.bookNow}</span>
                                <span class="open-app-btn__meta" id="salonAsideBookMeta" hidden></span>
                            </button>
                            <button type="button" class="sq-btn sq-btn-ghost sq-make-offer-toggle" id="salonMakeOfferToggle" aria-expanded="false" aria-controls="salonMakeOfferPanel">
                                <i class="fas fa-tag" aria-hidden="true"></i> ${esc(copy.makeOffer || "Faire une offre")}
                            </button>
                            <div class="sq-make-offer-panel" id="salonMakeOfferPanel" hidden>
                                <p class="sq-make-offer-panel__hint">${esc(copy.makeOfferHint || "")}</p>
                                <label class="sq-make-offer-panel__label" for="salonOfferService">${esc(copy.makeOfferService || "Prestation")}</label>
                                <select id="salonOfferService" class="sq-make-offer-panel__select">
                                    <option value="">${esc(copy.makeOfferSelectService || "Sélectionne une prestation")}</option>
                                    ${offerServiceOptions}
                                </select>
                                <label class="sq-make-offer-panel__label" for="salonOfferPrice">${esc(copy.makeOfferPrice || "Ton prix (€)")}</label>
                                <input type="number" id="salonOfferPrice" class="sq-make-offer-panel__input" min="1" step="1" inputmode="decimal" placeholder="ex. 80">
                                <button type="button" class="sq-btn sq-btn-fill sq-make-offer-panel__go" id="salonMakeOfferGo">${esc(copy.makeOfferContinue || "Continuer avec mon offre")}</button>
                                <p class="sq-make-offer-panel__err" id="salonMakeOfferErr" hidden></p>
                            </div>
                            <div class="sq-salon-detail__aside-about">
                                <h4 class="sq-salon-detail__aside-about-title">${esc(copy.aboutLabel || copy.aboutSalonShort || "À propos")}</h4>
                                <p class="sq-salon-detail__book-desc">${esc(aboutTeaser)}</p>
                            </div>
                            ${hoursBlock}
                            ${policyHtml}
                            <div class="sq-salon-detail__aside-contact sq-salon-detail__aside-contact--desktop">
                              ${contactActionsHtml}
                            </div>
                            <div id="download-section" class="sq-salon-download">
                                <h4 class="sq-salon-download__title">${copy.downloadTitle || copy.downloadAppCta || "Télécharger"}</h4>
                                <div class="sq-store-badges-mount" data-app="customer" data-center="true"></div>
                    </div>
                        </div>`;

    const aboutPanelHtml = `<div class="section sq-salon-about-block">
        <h3 class="section-title">${esc(copy.aboutSalonShort || copy.aboutTab || "À propos")}</h3>
        ${
          salonDescription
            ? `<p class="sq-salon-detail__desc">${esc(salonDescription)}</p>`
            : `<p class="empty-state">${esc(copy.defaultSalonDesc(salonName))}</p>`
        }
        ${hoursBlock}
        ${policyHtml}
      </div>`;

    const messagePanelHtml = messagingOn || socialLinks
      ? `<div class="section sq-salon-message-block">
        <h3 class="section-title">${esc(copy.messageTab || copy.messageSalon || "Message")}</h3>
        <p class="sq-salon-detail__desc">${esc(
          copy.messagePanelHint ||
            "Écrivez au salon : texte et photos d’inspiration, comme sur l’app."
        )}</p>
        ${contactActionsHtml}
      </div>`
      : "";

    const showMessageTab = Boolean(messagePanelHtml);

    const tabsNavHtml = `<nav class="sq-salon-detail__tabs" id="salonDetailTabs" role="tablist" aria-label="${esc(
      salonName
    )}">
        <button type="button" class="sq-salon-detail__tab is-active" role="tab" aria-selected="true" data-tab="services">${esc(
          copy.services
        )}</button>
        ${
          showBeautyPacksTab
            ? `<button type="button" class="sq-salon-detail__tab" role="tab" aria-selected="false" data-tab="packs">${esc(
                copy.beautyPacks || "Pack beauté"
              )}</button>`
            : ""
        }
        <button type="button" class="sq-salon-detail__tab" role="tab" aria-selected="false" data-tab="staff">${esc(
          copy.staff || copy.salonExpertsTitle
        )}</button>
        ${
          showMessageTab
            ? `<button type="button" class="sq-salon-detail__tab sq-salon-detail__tab--mobile" role="tab" aria-selected="false" data-tab="message">${esc(
                copy.messageTab || copy.messageSalon || "Message"
              )}</button>`
            : ""
        }
        <button type="button" class="sq-salon-detail__tab" role="tab" aria-selected="false" data-tab="products">${esc(
          copy.products
        )}</button>
        <button type="button" class="sq-salon-detail__tab" role="tab" aria-selected="false" data-tab="reviews">${esc(
          copy.reviews
        )}</button>
        <button type="button" class="sq-salon-detail__tab sq-salon-detail__tab--mobile" role="tab" aria-selected="false" data-tab="about">${esc(
          copy.aboutTab || copy.aboutSalonShort || "À propos"
        )}</button>
      </nav>`;

    const returnPath =
      `/salon/${salonSlugWithId}` + (pageLang !== "fr" ? `?lang=${pageLang}` : "");
    const clientAuth = authUrls(baseURL, returnPath, pageLang);
    const { salonPaymentOptions } = require("../../services/stripeConnect.service");
    const salonPayOpts = salonPaymentOptions(salon);

    const footerHtml = skedisyFooterHtml(baseURL, copy);
    const idfBanner = idfBannerHtml(copy);

    // Generate HTML with Open Graph and App Links meta tags
    const html = `<!DOCTYPE html>
<html lang="${pageLang}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${copy.metaSalonTitle(salonName).replace(/"/g, '&quot;')}</title>
    <meta name="description" content="${(salon.about ? salonDescription : copy.metaSalonDesc(salonName)).replace(/"/g, '&quot;')}">
    <meta name="robots" content="index,follow,max-image-preview:large">
    <meta name="keywords" content="${salonName}, ${copy.metaKeywords}${salonAddress ? ', ' + salonAddress.split(',').join(', ') : ''}">
    <link rel="canonical" href="${shareUrl}">
    
    <!-- Open Graph / Facebook -->
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${shareUrl}" />
    <meta property="og:title" content="${salonName}" />
    <meta property="og:description" content="${salonDescription}" />
    ${salonImage ? `<meta property="og:image" content="${salonImage}" />` : ''}
    <meta property="og:site_name" content="Skedisy" />
    
    <!-- Twitter -->
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:url" content="${shareUrl}" />
    <meta name="twitter:title" content="${salonName}" />
    <meta name="twitter:description" content="${salonDescription}" />
    ${salonImage ? `<meta name="twitter:image" content="${salonImage}" />` : ''}
    
    <!-- App Links (Android) -->
    <meta property="al:android:url" content="${deepLink}" />
    <meta property="al:android:package" content="${androidPackage}" />
    <meta property="al:android:app_name" content="Skedisy" />
    
    <!-- Universal Links (iOS) -->
    <meta property="al:ios:url" content="${deepLink}" />
    <meta property="al:ios:app_store_id" content="${iosAppStoreId}" />
    <meta property="al:ios:app_name" content="Skedisy" />
    
    <!-- Apple Smart App Banner -->
    ${iosAppStoreId ? `<meta name="apple-itunes-app" content="app-id=${iosAppStoreId}">` : ''}
    
    <!-- Structured Data (Schema.org) -->
    <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "BeautySalon",
      "name": "${salonName.replace(/"/g, '\\"')}",
      "description": "${salonDescription.replace(/"/g, '\\"')}",
      "url": "${shareUrl}",
      "image": "${salonImage || ''}",
      "address": {
        "@type": "PostalAddress",
        "streetAddress": "${(salon.addressDetails?.addressLine1 || '').replace(/"/g, '\\"')}",
        "addressLocality": "${(salon.addressDetails?.city || '').replace(/"/g, '\\"')}",
        "addressRegion": "${(salon.addressDetails?.state || '').replace(/"/g, '\\"')}",
        "addressCountry": "${(salon.addressDetails?.country || '').replace(/"/g, '\\"')}"
      },
      "geo": {
        "@type": "GeoCoordinates",
        "latitude": "${salon.locationCoordinates?.latitude || ''}",
        "longitude": "${salon.locationCoordinates?.longitude || ''}"
      },
      "aggregateRating": ${salonRating > 0 ? `{
        "@type": "AggregateRating",
        "ratingValue": "${salonRating}",
        "reviewCount": "${salonReviewCount}"
      }` : 'null'},
      "priceRange": "${salon.serviceIds && salon.serviceIds.length > 0 ? '$$' : ''}",
      "openingHoursSpecification": ${salon.salonTime && salon.salonTime.length > 0 ? JSON.stringify(salon.salonTime.filter(t => t.isActive && t.openTime && t.closedTime).map(t => ({
        "@type": "OpeningHoursSpecification",
        "dayOfWeek": t.day,
        "opens": t.openTime,
        "closes": t.closedTime
      }))) : '[]'}
    }
    </script>
    
    <!-- Fallback redirect to app store or app -->
    <script>
        // Try to open app, fallback to app store or download page
        function openApp(serviceId) {
            const serviceIdParam = (serviceId !== undefined && serviceId !== null && String(serviceId).trim() !== "")
                ? String(serviceId).trim() : "";
            let deepLink = "${deepLinkScheme}://salon/${salon._id}";
            if (serviceIdParam) {
                deepLink += "?serviceId=" + encodeURIComponent(serviceIdParam);
            }
            const androidPackage = "${androidPackage}";
            const iosAppStoreIdRaw = "${iosAppStoreId}";
            const iosAppStoreId = (iosAppStoreIdRaw && iosAppStoreIdRaw !== "undefined" && iosAppStoreIdRaw !== "null" && iosAppStoreIdRaw.trim() !== "") 
                ? iosAppStoreIdRaw 
                : "6752954525"; // Fallback to Skedisy iOS App Store ID
            const androidStoreUrl = "https://play.google.com/store/apps/details?id=" + androidPackage;
            const iosStoreUrl = "https://apps.apple.com/app/id" + iosAppStoreId;
            const baseURL = "${baseURL}";
            const downloadPageUrl = (baseURL && baseURL !== "undefined" && baseURL.trim() !== "") ? baseURL : "https://skedisy.com";
            
            // Detect device
            const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
            const isAndroid = /Android/.test(navigator.userAgent);
            const isMobile = isIOS || isAndroid;
            
            // For desktop/computer: redirect to marketing home (get-app anchors; same as salonportal script.js)
            if (!isMobile) {
                const base = (downloadPageUrl || "https://skedisy.com").replace(/\/+$/, "");
                window.location.href = base + "/#download-customer";
                return;
            }
            
            // For mobile devices: try to open app, fallback to app store
            let appOpened = false;
            let pageHidden = false;
            const startTime = Date.now();
            
            // Track if page becomes hidden (indicates app might have opened)
            const handleVisibilityChange = function() {
                if (document.hidden) {
                    pageHidden = true;
                }
            };
            document.addEventListener('visibilitychange', handleVisibilityChange);
            
            // Track if page loses focus (another indicator app opened)
            const handleBlur = function() {
                pageHidden = true;
            };
            window.addEventListener('blur', handleBlur);
            
            // Try to open app via deep link
            window.location.href = deepLink;
            
            // Check if app opened after a short delay
            setTimeout(function() {
                // Remove event listeners
                document.removeEventListener('visibilitychange', handleVisibilityChange);
                window.removeEventListener('blur', handleBlur);
                
                // If page is still visible and focused, app likely didn't open
                // Redirect to appropriate app store
                if (!pageHidden && document.hasFocus()) {
                    if (isIOS) {
                        window.location.href = iosStoreUrl;
                    } else if (isAndroid) {
                        window.location.href = androidStoreUrl;
                    }
                }
            }, 2500); // Wait 2.5 seconds to check if app opened
        }
    </script>
    
    <link href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css" rel="stylesheet">
    <link rel="icon" href="${baseURL}/favicon.svg" type="image/svg+xml">
    <link rel="icon" href="${baseURL}/favicon.ico" type="image/x-icon">
    <meta name="theme-color" content="#c45c26">
    <link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="${baseURL}/styles.css">
    <link rel="stylesheet" href="${baseURL}/public-pages.css">
    ${global.settingJSON?.isStripePay && global.settingJSON?.stripePublishableKey ? `<script src="https://js.stripe.com/v3/"></script>` : ""}
</head>
<body class="sk-public-page sq-page client-page">
    <div class="qr-topright qr-topright--client desktop-only">
        <div class="qr-top-flex">
            <div class="qr-top-block" data-app-type="customer" onclick="openPhoneSelection('customer')">
                <div class="qr-code-wrapper">
                    <div id="qr-customer-top"></div>
                    <img class="qr-logo-overlay" src="${baseURL}/images/logo.png" alt="Skedisy">
                </div>
                <div class="qr-label">${copy.qrCustomer}</div>
            </div>
        </div>
    </div>

    <nav class="navbar sq-navbar sq-navbar--adencer">
        <div class="nav-container sq-adencer-header">
            <div class="nav-logo">
                <a href="${baseURL}/" style="text-decoration: none; color: inherit; display:inline-flex; align-items:center; gap:8px;">
                    <img class="sq-nav-logo-img" src="${baseURL}/images/logo.png" alt="Skedisy" onerror="this.style.display='none'; this.nextElementSibling.style.display='inline';">
                    <h2 style="margin:0;">Skedisy</h2>
                </a>
            </div>
            <div class="sq-adencer-header__links desktop-only">
                <a href="${baseURL}/blog/">Blog</a>
                <a href="${baseURL}/aide/">${pageLang === "fr" ? "Aide" : "Help"}</a>
                <a href="${baseURL}/professionnel/">Pro</a>
                <button type="button" class="lang-switcher" data-lang="${pageLang === "fr" ? "en" : "fr"}" title="Language"><i class="fas fa-globe"></i> <span>${pageLang === "fr" ? "FR" : "EN"}</span></button>
            </div>
            <div class="sq-adencer-header__cta desktop-only">
                <a href="${clientAuth.login}" class="sq-btn sq-btn-ghost" rel="nofollow" data-auth-return>${copy.headerLogin}</a>
                <a href="${clientAuth.signup || `${baseURL}/compte/inscription`}" class="sq-btn sq-btn-fill" rel="nofollow" data-auth-return>${copy.createAccount || (pageLang === "fr" ? "Créer un compte" : "Create account")}</a>
            </div>
            <div class="mobile-menu-wrapper">
                <div class="hamburger mobile-only" id="mobileMenuToggle">
                    <span></span>
                    <span></span>
                    <span></span>
                </div>
            </div>
        </div>
        <div class="mobile-menu-overlay" id="mobileMenuOverlay"></div>
        <div class="mobile-menu" id="mobileMenu">
            <div class="mobile-menu-header">
                <h3>${esc(copy.forClients || "Pour les clientes")}</h3>
                <div class="mobile-menu-header-right">
                    <button class="lang-switcher mobile-only" data-lang="${pageLang === "fr" ? "en" : "fr"}" title="Language"><i class="fas fa-globe"></i> <span>${pageLang === "fr" ? "FR" : "EN"}</span></button>
                    <button class="mobile-menu-close" id="mobileMenuClose" type="button" aria-label="Fermer">&times;</button>
                </div>
            </div>
            <div class="mobile-menu-content mobile-menu-content--client">
                <a href="${clientAuth.login}" class="btn-login-mobile-menu" rel="nofollow" data-auth-return>${esc(copy.headerLogin)}</a>
                <a href="${clientAuth.signup || `${baseURL}/compte/inscription`}" class="btn-login-mobile-menu" rel="nofollow" data-auth-return>${esc(copy.createAccount || (pageLang === "fr" ? "Créer un compte" : "Create account"))}</a>
                <a href="${baseURL}/blog/" class="btn-login-mobile-menu">Blog</a>
                <a href="${baseURL}/aide/" class="btn-login-mobile-menu">${pageLang === "fr" ? "Aide" : "Help"}</a>
                <button type="button" class="btn-login-mobile-menu btn-mobile-action" data-mobile-download="customer">${esc(copy.downloadAppCta || copy.bookOnApp || "Télécharger l'app")}</button>
                <div class="mobile-categories-panel">
                    <button type="button" class="btn-login-mobile-menu mobile-categories-toggle" id="mobileCategoriesToggle" aria-expanded="false" aria-controls="mobileCategoriesDrawer">
                        <span>${esc(copy.allCategoriesTab || copy.services || "Toutes les catégories")}</span>
                        <i class="fas fa-chevron-down mobile-categories-toggle__icon" aria-hidden="true"></i>
                    </button>
                    <div class="mobile-categories-drawer" id="mobileCategoriesDrawer" hidden>
                        <div class="mobile-categories-drawer__head">
                            <span>${esc(copy.allCategoriesTab || "Toutes les catégories")}</span>
                            <button type="button" class="mobile-categories-drawer__close" id="mobileCategoriesClose" aria-label="Fermer">&times;</button>
                        </div>
                        <div class="mobile-categories" id="mobileCategories"></div>
                    </div>
                </div>
                <a href="${baseURL}/professionnel/" class="btn-login-mobile-menu btn-for-business-mobile">${esc(copy.forBusiness || "Pour les professionnels")}</a>
            </div>
        </div>
    </nav>
    
    <div class="main-wrapper sq-salon-detail">
        <div class="content-wrapper sq-salon-detail__page">
            <div class="container">
                ${salonCoverHtml}

                <div class="sq-salon-detail__head content-grid">
                    <div class="sq-salon-detail__meta main-content">
                        <div class="sq-salon-detail__identity">
                            <div class="sq-salon-detail__avatar">${avatarHtml}</div>
                            <div class="sq-salon-detail__identity-text">
                                <h1 class="sq-salon-detail__title">${salonName.replace(/"/g, "&quot;").replace(/</g, "&lt;")}</h1>
                                ${socialAccountsUnderNameHtml}
                                ${salonRatingBlock}
                                ${salonAddressBlock}
                            </div>
                        </div>
                        ${tabsNavHtml}
                        <div class="sq-salon-detail__panels" id="salonDetailPanels">
                          <div class="sq-salon-detail__panel is-active" role="tabpanel" data-panel="services">${servicesHtml}</div>
                          ${
                            showBeautyPacksTab
                              ? `<div class="sq-salon-detail__panel" role="tabpanel" data-panel="packs" hidden>${beautyPacksHtml}</div>`
                              : ""
                          }
                          <div class="sq-salon-detail__panel" role="tabpanel" data-panel="staff" hidden>${staffHtml}</div>
                          ${
                            showMessageTab
                              ? `<div class="sq-salon-detail__panel sq-salon-detail__panel--mobile" role="tabpanel" data-panel="message" hidden>${messagePanelHtml}</div>`
                              : ""
                          }
                          <div class="sq-salon-detail__panel" role="tabpanel" data-panel="products" hidden>${productsHtml}</div>
                          <div class="sq-salon-detail__panel" role="tabpanel" data-panel="reviews" hidden>${reviewsHtml}${
                            socialLinks
                              ? `<div class="sq-salon-social-after-reviews"><p class="sq-salon-social-after-reviews__label">${esc(
                                  pageLang === "fr" ? "Suivre le salon" : "Follow the salon"
                                )}</p>${socialLinks}</div>`
                              : ""
                          }</div>
                          <div class="sq-salon-detail__panel sq-salon-detail__panel--mobile" role="tabpanel" data-panel="about" hidden>${aboutPanelHtml}</div>
                        </div>
                    </div>
                    <aside class="sq-salon-detail__aside sidebar-content">
                        ${bookingCardHtml}
                    </aside>
                </div>
            </div>
        </div>
        
        ${footerHtml}
    </div>
    
    <!-- Sticky booking bar: mobile always; desktop when services selected -->
    <div class="sticky-booking-btn" id="salonStickyBookingBar">
        <button type="button" id="salonStickyBookingBtn">
            <i class="fas fa-calendar-check"></i> ${copy.bookNow}
        </button>
    </div>
    
    <div id="salonBookingModal" class="sq-booking-modal" aria-hidden="true">
        <div class="sq-booking-modal__backdrop" data-close-booking></div>
        <div class="sq-booking-modal__panel" role="dialog" aria-labelledby="bookingModalTitle">
            <div class="sq-booking-modal__head">
                <button type="button" class="sq-booking-modal__back" id="bookingModalBack" hidden aria-label="Retour">‹</button>
                <h2 id="bookingModalTitle" class="sq-booking-modal__title">${copy.bookNow}</h2>
                <button type="button" class="sq-booking-modal__close" data-close-booking aria-label="Fermer">&times;</button>
            </div>
            <div id="salonBookingStickyBar" class="sq-booking-sticky-bar sq-booking-sticky-bar--hidden" aria-live="polite"></div>
            <div id="salonBookingSteps" class="sq-booking-steps"></div>
        </div>
    </div>

    <div id="salonProductModal" class="sq-booking-modal sq-product-modal" aria-hidden="true">
        <div class="sq-booking-modal__backdrop" data-close-product></div>
        <div class="sq-booking-modal__panel" role="dialog" aria-labelledby="productModalTitle">
            <div class="sq-booking-modal__head">
                <button type="button" class="sq-booking-modal__close" data-close-product aria-label="Fermer">&times;</button>
                <h2 id="productModalTitle" class="sq-booking-modal__title">${copy.products}</h2>
            </div>
            <div id="salonProductStickyBar" class="sq-booking-sticky-bar sq-booking-sticky-bar--hidden" aria-live="polite"></div>
            <div id="salonProductSteps" class="sq-booking-steps"></div>
        </div>
    </div>

    ${""}

    <script>
        window.SKEDISY_SALON_BOOKING = {
            salonId: "${salon._id}",
            salonName: ${JSON.stringify(salonName)},
            slug: ${JSON.stringify(salonSlugWithId)},
            language: ${JSON.stringify(pageLang)},
            currency: ${JSON.stringify(currency)},
            tax: ${global.settingJSON?.tax || 0},
            afroProjectFlowEnabled: ${afroFlowEnabled},
            cancellationPolicy: ${JSON.stringify({
              enabled: Boolean(policy.enabled),
              freeCancelHours: policy.freeCancelHours ?? 24,
              lateCancelPercent: policy.lateCancelPercent ?? 50,
              noShowPercent: policy.noShowPercent ?? 100,
              lateArrivalMinutes: policy.lateArrivalMinutes ?? 15,
            })},
            services: ${JSON.stringify(bookingServices)},
            packages: ${JSON.stringify(
              beautyPacks.map((p) => ({
                id: String(p.id || ""),
                name: String(p.name || "Pack beauté"),
                description: String(p.description || ""),
                visitCount: Number(p.visitCount) || 1,
                priceHint: String(p.priceHint || ""),
                serviceIds: (Array.isArray(p.serviceIds) ? p.serviceIds : []).map(String),
                extras: Array.isArray(p.extras)
                  ? p.extras.map((x) => String(x || "").trim()).filter(Boolean)
                  : [],
              }))
            )},
            categories: ${JSON.stringify(bookingCategories)},
            experts: ${JSON.stringify(bookingExperts)},
            copy: {
                allCategoriesTab: ${JSON.stringify(copy.allCategoriesTab)},
                afroAddonsTitle: ${JSON.stringify(copy.afroAddonsTitle)},
                policyAcceptLabel: ${JSON.stringify(copy.policyAcceptLabel)},
                policyAcceptRequired: ${JSON.stringify(copy.policyAcceptRequired)},
                lateArrivalHint: ${JSON.stringify(copy.lateArrivalHint)},
                selectServices: ${JSON.stringify(copy.selectServices)},
                selectExpert: ${JSON.stringify(copy.selectExpert)},
                selectDateTime: ${JSON.stringify(copy.selectDateTime)},
                selectDate: ${JSON.stringify(copy.selectDate)},
                availableSlots: ${JSON.stringify(copy.availableSlots)},
                monthPrev: ${JSON.stringify(copy.monthPrev)},
                monthNext: ${JSON.stringify(copy.monthNext)},
                yourDetails: ${JSON.stringify(copy.yourDetails)},
                paymentTitle: ${JSON.stringify(copy.paymentTitle)},
                confirmBooking: ${JSON.stringify(copy.confirmBooking)},
                payAtSalon: ${JSON.stringify(copy.payAtSalon)},
                payWithStripe: ${JSON.stringify(copy.payWithStripe)},
                payWithWallet: ${JSON.stringify(copy.payWithWallet)},
                payWithWalletBalance: ${JSON.stringify(copy.payWithWalletBalance)},
                walletInsufficient: ${JSON.stringify(copy.walletInsufficient)},
                couponCode: ${JSON.stringify(copy.couponCode)},
                applyCoupon: ${JSON.stringify(copy.applyCoupon)},
                removeCoupon: ${JSON.stringify(copy.removeCoupon)},
                couponApplied: ${JSON.stringify(copy.couponApplied)},
                subtotal: ${JSON.stringify(copy.subtotal)},
                taxLabel: ${JSON.stringify(copy.taxLabel)},
                discount: ${JSON.stringify(copy.discount)},
                totalLabel: ${JSON.stringify(copy.totalLabel)},
                selectPayment: ${JSON.stringify(copy.selectPayment)},
                stripeSecure: ${JSON.stringify(copy.stripeSecure)},
                bookingSuccess: ${JSON.stringify(copy.bookingSuccess)},
                bookingCancelEmailHint: ${JSON.stringify(copy.bookingCancelEmailHint)},
                min: ${JSON.stringify(copy.min)},
                bookNow: ${JSON.stringify(copy.bookNow)},
                bookPack: ${JSON.stringify(copy.bookPack || copy.bookNow || "Réserver")},
                beautyPackSelected: ${JSON.stringify(
                  copy.beautyPackSelected || "Pack sélectionné"
                )},
                beautyPackEmpty: ${JSON.stringify(
                  copy.beautyPackEmpty ||
                    "Ce pack n'a plus de prestations disponibles."
                )},
                makeOfferSelectService: ${JSON.stringify(copy.makeOfferSelectService)},
                makeOfferInvalidPrice: ${JSON.stringify(copy.makeOfferInvalidPrice)},
                makeOfferNormalPrice: ${JSON.stringify(copy.makeOfferNormalPrice)},
                makeOfferProposedPrice: ${JSON.stringify(copy.makeOfferProposedPrice)},
                continue: ${JSON.stringify(copy.continue)},
                back: ${JSON.stringify(copy.back)},
                enterCouponCode: ${JSON.stringify(copy.enterCouponCode)},
                couponInvalid: ${JSON.stringify(copy.couponInvalid)},
                couponPlaceholder: ${JSON.stringify(copy.couponPlaceholder)},
                missingFields: ${JSON.stringify(copy.missingFields)},
                stripeUnavailable: ${JSON.stringify(copy.stripeUnavailable)},
                stripeNotLoaded: ${JSON.stringify(copy.stripeNotLoaded)},
                stripeEnterCard: ${JSON.stringify(copy.stripeEnterCard)},
                paymentCancelled: ${JSON.stringify(copy.paymentCancelled)},
                selectOneService: ${JSON.stringify(copy.selectOneService)},
                servicesMultiHint: ${JSON.stringify(copy.servicesMultiHint)},
                serviceTapToSelect: ${JSON.stringify(copy.serviceTapToSelect)},
                serviceTapToDeselect: ${JSON.stringify(copy.serviceTapToDeselect)},
                bookNowWithCount: ${JSON.stringify(copy.bookNowWithCount)},
                expertPreselectedHint: ${JSON.stringify(copy.expertPreselectedHint)},
                addOrChangeServices: ${JSON.stringify(copy.addOrChangeServices)},
                servicesSelectedCount: ${JSON.stringify(copy.servicesSelectedCount)},
                serviceAddToSelection: ${JSON.stringify(copy.serviceAddToSelection)},
                serviceRemoveFromSelection: ${JSON.stringify(copy.serviceRemoveFromSelection)},
                serviceSelectedBadge: ${JSON.stringify(copy.serviceSelectedBadge)},
                serviceContinueSelection: ${JSON.stringify(copy.serviceContinueSelection)},
                noExpertForService: ${JSON.stringify(copy.noExpertForService)},
                dateLabel: ${JSON.stringify(copy.dateLabel)},
                loading: ${JSON.stringify(copy.loading)},
                slotsClosed: ${JSON.stringify(copy.slotsClosed)},
                slotMorning: ${JSON.stringify(copy.slotMorning)},
                slotAfternoon: ${JSON.stringify(copy.slotAfternoon)},
                emailLabel: ${JSON.stringify(copy.emailLabel)},
                phoneLabel: ${JSON.stringify(copy.phoneLabel)},
                otpLabel: ${JSON.stringify(copy.otpLabel)},
                otpPlaceholder: ${JSON.stringify(copy.otpPlaceholder)},
                sendOtp: ${JSON.stringify(copy.sendOtp)},
                otpSent: ${JSON.stringify(copy.otpSent)},
                genericError: ${JSON.stringify(copy.genericError)},
                emailPhoneRequired: ${JSON.stringify(copy.emailPhoneRequired)},
                enterOtp: ${JSON.stringify(copy.enterOtp)},
                verifyFailed: ${JSON.stringify(copy.verifyFailed)},
                sessionExpired: ${JSON.stringify(copy.sessionExpired)},
                bookingFailed: ${JSON.stringify(copy.bookingFailed)},
                missingFieldAccount: ${JSON.stringify(copy.missingFieldAccount)},
                missingFieldExpert: ${JSON.stringify(copy.missingFieldExpert)},
                missingFieldSalon: ${JSON.stringify(copy.missingFieldSalon)},
                missingFieldService: ${JSON.stringify(copy.missingFieldService)},
                missingFieldDate: ${JSON.stringify(copy.missingFieldDate)},
                missingFieldSlot: ${JSON.stringify(copy.missingFieldSlot)},
                missingFieldAmount: ${JSON.stringify(copy.missingFieldAmount)},
                missingFieldAmountTtc: ${JSON.stringify(copy.missingFieldAmountTtc)},
                missingFieldPlace: ${JSON.stringify(copy.missingFieldPlace)},
                slotBusy: ${JSON.stringify(copy.slotBusy)},
                slotInvalid: ${JSON.stringify(copy.slotInvalid)},
                slotSelectedRange: ${JSON.stringify(copy.slotSelectedRange)},
                noticeContinue: ${JSON.stringify(copy.noticeContinue)},
                bookAsGuest: ${JSON.stringify(copy.bookAsGuest)},
                alreadyHaveAccount: ${JSON.stringify(copy.alreadyHaveAccount)},
                authSignInLink: ${JSON.stringify(copy.authSignInLink)},
                authOr: ${JSON.stringify(copy.authOr)},
                authSignUpLink: ${JSON.stringify(copy.authSignUpLink)},
                connectedAs: ${JSON.stringify(copy.connectedAs)},
                authUseOtherAccount: ${JSON.stringify(copy.authUseOtherAccount)},
                afroProjectBadge: ${JSON.stringify(copy.afroProjectBadge)},
                afroFromPrice: ${JSON.stringify(copy.afroFromPrice)},
                afroDurationHint: ${JSON.stringify(copy.afroDurationHint)},
                afroConfigTitle: ${JSON.stringify(copy.afroConfigTitle)},
                afroConfigHint: ${JSON.stringify(copy.afroConfigHint)},
                afroPrecisionChoiceTitle: ${JSON.stringify(copy.afroPrecisionChoiceTitle)},
                afroPrecisionChoiceHint: ${JSON.stringify(copy.afroPrecisionChoiceHint)},
                afroPrecisionAdd: ${JSON.stringify(copy.afroPrecisionAdd)},
                afroPrecisionSkip: ${JSON.stringify(copy.afroPrecisionSkip)},
                afroSeeQuote: ${JSON.stringify(copy.afroSeeQuote)},
                afroQuoteTitle: ${JSON.stringify(copy.afroQuoteTitle)},
                afroQuoteHint: ${JSON.stringify(copy.afroQuoteHint)},
                afroQuoteLocked: ${JSON.stringify(copy.afroQuoteLocked)},
                afroEstimatedDuration: ${JSON.stringify(copy.afroEstimatedDuration)},
                afroDeposit: ${JSON.stringify(copy.afroDeposit)},
                afroBalanceDue: ${JSON.stringify(copy.afroBalanceDue)},
                afroAcceptQuote: ${JSON.stringify(copy.afroAcceptQuote)},
                afroReviewTitle: ${JSON.stringify(copy.afroReviewTitle)},
                afroReviewHint: ${JSON.stringify(copy.afroReviewHint)},
                afroClose: ${JSON.stringify(copy.afroClose)},
                afroPhotoLabel: ${JSON.stringify(copy.afroPhotoLabel)},
                afroPhotoOptional: ${JSON.stringify(copy.afroPhotoOptional)},
                afroPhotoHint: ${JSON.stringify(copy.afroPhotoHint)},
                afroPhotoRequired: ${JSON.stringify(copy.afroPhotoRequired)},
                afroPhotoUploading: ${JSON.stringify(copy.afroPhotoUploading)},
                afroPhotoUploadFailed: ${JSON.stringify(copy.afroPhotoUploadFailed)},
                afroDepositPayHint: ${JSON.stringify(copy.afroDepositPayHint)},
                afroDepositStripeHint: ${JSON.stringify(copy.afroDepositStripeHint)},
                afroConfirmWithDeposit: ${JSON.stringify(copy.afroConfirmWithDeposit)},
                afroCancelPolicyHint: ${JSON.stringify(copy.afroCancelPolicyHint)},
                afroPrepTitle: ${JSON.stringify(copy.afroPrepTitle)},
                afroPrep1: ${JSON.stringify(copy.afroPrep1)},
                afroPrep2: ${JSON.stringify(copy.afroPrep2)},
                afroPrep3: ${JSON.stringify(copy.afroPrep3)},
                afroServiceInfoDuration: ${JSON.stringify(copy.afroServiceInfoDuration)},
                afroContinuePending: ${JSON.stringify(copy.afroContinuePending)},
                afroConfirmUnified: ${JSON.stringify(copy.afroConfirmUnified)},
                manageReschedule: ${JSON.stringify(copy.manageReschedule)},
                manageCancel: ${JSON.stringify(copy.manageCancel)},
                manageCancelConfirm: ${JSON.stringify(copy.manageCancelConfirm)},
                manageRescheduleConfirm: ${JSON.stringify(copy.manageRescheduleConfirm)},
                manageRescheduleLead: ${JSON.stringify(copy.manageRescheduleLead)},
                upcomingTitle: ${JSON.stringify(copy.upcomingTitle)},
                bookNewSlot: ${JSON.stringify(copy.bookNewSlot)},
                noShowPolicyTitle: ${JSON.stringify(copy.noShowPolicyTitle)},
                freeCancelHint: ${JSON.stringify(copy.freeCancelHint)},
                lateCancelHint: ${JSON.stringify(copy.lateCancelHint)},
                noShowHint: ${JSON.stringify(copy.noShowHint)},
                serviceIncludesTitle: ${JSON.stringify(copy.serviceIncludesTitle)},
                servicePrepTitle: ${JSON.stringify(copy.servicePrepTitle)},
                servicePrepMust: ${JSON.stringify(copy.servicePrepMust)},
                servicePrepAvoid: ${JSON.stringify(copy.servicePrepAvoid)},
                serviceInspirationTitle: ${JSON.stringify(copy.serviceInspirationTitle)},
                serviceInspirationHint: ${JSON.stringify(copy.serviceInspirationHint)},
                serviceAddonsTitle: ${JSON.stringify(copy.serviceAddonsTitle)},
                serviceProductsTitle: ${JSON.stringify(copy.serviceProductsTitle)},
                serviceProductAdd: ${JSON.stringify(copy.serviceProductAdd)},
                serviceProductSelect: ${JSON.stringify(copy.serviceProductSelect)},
                serviceProductOutOfStock: ${JSON.stringify(copy.serviceProductOutOfStock)},
                serviceInspirationUpload: ${JSON.stringify(copy.serviceInspirationUpload)},
                serviceInspirationChange: ${JSON.stringify(copy.serviceInspirationChange)},
                serviceLiveTotal: ${JSON.stringify(copy.serviceLiveTotal)},
                serviceDurationTitle: ${JSON.stringify(copy.serviceDurationTitle)},
                servicePriceTitle: ${JSON.stringify(copy.servicePriceTitle)},
                serviceDepositTitle: ${JSON.stringify(copy.serviceDepositTitle)},
                serviceImportantTitle: ${JSON.stringify(copy.serviceImportantTitle)},
                serviceSeeDetails: ${JSON.stringify(copy.serviceSeeDetails)},
                serviceHideDetails: ${JSON.stringify(copy.serviceHideDetails)},
                reviewsCount: ${JSON.stringify(copy.reviewsCount)}
            },
            authUrls: {
                login: ${JSON.stringify(clientAuth.login)},
                signup: ${JSON.stringify(clientAuth.signup)},
                returnPath: ${JSON.stringify(clientAuth.returnPath || returnPath)}
            },
            salonAcceptsStripe: ${!!salonPayOpts.acceptStripe},
            salonAcceptsCash: ${salonPayOpts.acceptCash !== false},
            payment: {
                isStripePay: ${!!global.settingJSON?.isStripePay},
                isWalletPay: ${!!global.settingJSON?.isWalletPay},
                cashAfterService: ${global.settingJSON?.cashAfterService !== false},
                stripePublishableKey: ${JSON.stringify((global.settingJSON?.stripePublishableKey || "").trim())},
                currencyName: ${JSON.stringify((global.settingJSON?.currencyName || "eur").toLowerCase())}
            }
        };
    </script>
    <script>
        window.SKEDISY_SALON_PRODUCTS = {
            salonId: "${salon._id}",
            salonName: ${JSON.stringify(salonName)},
            language: ${JSON.stringify(pageLang)},
            currency: ${JSON.stringify(currency)},
            products: ${JSON.stringify(salonProducts)},
            copy: {
                productBuyNow: ${JSON.stringify(copy.productBuyNow)},
                productOutOfStock: ${JSON.stringify(copy.productOutOfStock)},
                productQuantity: ${JSON.stringify(copy.productQuantity)},
                productShipping: ${JSON.stringify(copy.productShipping)},
                productSelectAttribute: ${JSON.stringify(copy.productSelectAttribute)},
                productSelectAllAttributes: ${JSON.stringify(copy.productSelectAllAttributes)},
                productDeliveryTitle: ${JSON.stringify(copy.productDeliveryTitle)},
                productDeliveryHint: ${JSON.stringify(copy.productDeliveryHint)},
                productAddressName: ${JSON.stringify(copy.productAddressName)},
                productAddressLine: ${JSON.stringify(copy.productAddressLine)},
                productAddressCity: ${JSON.stringify(copy.productAddressCity)},
                productAddressState: ${JSON.stringify(copy.productAddressState)},
                productAddressZip: ${JSON.stringify(copy.productAddressZip)},
                productAddressCountry: ${JSON.stringify(copy.productAddressCountry)},
                productUseAddress: ${JSON.stringify(copy.productUseAddress)},
                productAddAddress: ${JSON.stringify(copy.productAddAddress)},
                productOrderTitle: ${JSON.stringify(copy.productOrderTitle)},
                productOrderConfirm: ${JSON.stringify(copy.productOrderConfirm)},
                productOrderSuccess: ${JSON.stringify(copy.productOrderSuccess)},
                productOrderFailed: ${JSON.stringify(copy.productOrderFailed)},
                productStepProduct: ${JSON.stringify(copy.productStepProduct)},
                productStepDelivery: ${JSON.stringify(copy.productStepDelivery)},
                productStepPayment: ${JSON.stringify(copy.productStepPayment)},
                productStepDone: ${JSON.stringify(copy.productStepDone)},
                productOrderSuccessTitle: ${JSON.stringify(copy.productOrderSuccessTitle)},
                productWalletTopUp: ${JSON.stringify(copy.productWalletTopUp)},
                productWalletDisabled: ${JSON.stringify(copy.productWalletDisabled)},
                productLoading: ${JSON.stringify(copy.productLoading)},
                productDescription: ${JSON.stringify(copy.productDescription)},
                subtotal: ${JSON.stringify(copy.subtotal)},
                totalLabel: ${JSON.stringify(copy.totalLabel)},
                selectPayment: ${JSON.stringify(copy.selectPayment)},
                payWithWallet: ${JSON.stringify(copy.payWithWallet)},
                payWithWalletBalance: ${JSON.stringify(copy.payWithWalletBalance)},
                walletInsufficient: ${JSON.stringify(copy.walletInsufficient)},
                yourDetails: ${JSON.stringify(copy.yourDetails)},
                alreadyHaveAccount: ${JSON.stringify(copy.alreadyHaveAccount)},
                authSignInLink: ${JSON.stringify(copy.authSignInLink)},
                authOr: ${JSON.stringify(copy.authOr)},
                authSignUpLink: ${JSON.stringify(copy.authSignUpLink)},
                back: ${JSON.stringify(copy.back)},
                continue: ${JSON.stringify(copy.continue)},
                noticeContinue: ${JSON.stringify(copy.noticeContinue)},
                genericError: ${JSON.stringify(copy.genericError)},
                loading: ${JSON.stringify(copy.loading)}
            },
            authUrls: {
                login: ${JSON.stringify(clientAuth.login)},
                signup: ${JSON.stringify(clientAuth.signup)},
                returnPath: ${JSON.stringify(clientAuth.returnPath || returnPath)}
            },
            payment: {
                isWalletPay: ${!!global.settingJSON?.isWalletPay}
            }
        };
        window.SKEDISY_SALON_MESSAGING = {
            salonId: "${salon._id}",
            salonName: ${JSON.stringify(salonName)},
            salonMobile: ${JSON.stringify(salonMobile)},
            messagingEnabled: ${messagingOn},
            language: ${JSON.stringify(pageLang)},
            authUrls: {
                login: ${JSON.stringify(clientAuth.login)},
                signup: ${JSON.stringify(clientAuth.signup)},
                returnPath: ${JSON.stringify(clientAuth.returnPath || returnPath)}
            },
            copy: {
                messageTitle: ${JSON.stringify(copy.messageTitle)},
                messageEyebrow: ${JSON.stringify(copy.messageEyebrow)},
                messagePromise: ${JSON.stringify(copy.messagePromise)},
                messageTopicsLabel: ${JSON.stringify(copy.messageTopicsLabel)},
                messageEmptyTitle: ${JSON.stringify(copy.messageEmptyTitle)},
                messageSalon: ${JSON.stringify(copy.messageSalon)},
                messagePlaceholder: ${JSON.stringify(copy.messagePlaceholder)},
                messageSend: ${JSON.stringify(copy.messageSend)},
                messageAddPhoto: ${JSON.stringify(copy.messageAddPhoto)},
                messageEmpty: ${JSON.stringify(copy.messageEmpty)},
                messageLoginHint: ${JSON.stringify(copy.messageLoginHint)},
                messageUrgentHint: ${JSON.stringify(copy.messageUrgentHint)},
                messageSending: ${JSON.stringify(copy.messageSending)},
                messageError: ${JSON.stringify(copy.messageError)},
                messageSalonHint: ${JSON.stringify(copy.messageSalonHint)},
                messageTopicPrice: ${JSON.stringify(copy.messageTopicPrice)},
                messageTopicBooking: ${JSON.stringify(copy.messageTopicBooking)},
                messageTopicPrep: ${JSON.stringify(copy.messageTopicPrep)},
                messageTopicTechnical: ${JSON.stringify(copy.messageTopicTechnical)},
                messageTopicCancel: ${JSON.stringify(copy.messageTopicCancel)},
                messageTopicPayment: ${JSON.stringify(copy.messageTopicPayment)},
                messageAutoReplyTag: ${JSON.stringify(copy.messageAutoReplyTag)},
                bookNow: ${JSON.stringify(copy.bookNow)},
                callSalon: ${JSON.stringify(copy.callSalon)},
                authSignInLink: ${JSON.stringify(copy.authSignInLink)},
                authSignUpLink: ${JSON.stringify(copy.authSignUpLink)},
                authOr: ${JSON.stringify(copy.authOr)},
                loading: ${JSON.stringify(copy.loading)}
            }
        };
    </script>
    <script src="${baseURL}/salon-booking.js"></script>
    <script src="${baseURL}/salon-messaging.js"></script>
    <script src="${baseURL}/salon-product.js"></script>
    <script type="module" src="${baseURL}/qr-code-init.js"></script>
    <script src="${baseURL}/script.js"></script>
    <script>
      (function () {
        const backBtn = document.getElementById("salonDetailBack");
        if (backBtn) {
          backBtn.addEventListener("click", function (e) {
            try {
              const ref = document.referrer || "";
              const sameHost = ref && ref.indexOf(location.host) !== -1;
              if (sameHost && window.history.length > 1) {
                e.preventDefault();
                window.history.back();
              }
            } catch (_) {}
          });
        }

        const tabs = document.getElementById("salonDetailTabs");
        const panelsRoot = document.getElementById("salonDetailPanels");
        if (!tabs || !panelsRoot) return;

        function activate(name) {
          const tabBtns = tabs.querySelectorAll("[data-tab]");
          const panels = panelsRoot.querySelectorAll("[data-panel]");
          tabBtns.forEach((btn) => {
            const on = btn.getAttribute("data-tab") === name;
            btn.classList.toggle("is-active", on);
            btn.setAttribute("aria-selected", on ? "true" : "false");
          });
          panels.forEach((panel) => {
            const on = panel.getAttribute("data-panel") === name;
            panel.classList.toggle("is-active", on);
            if (on) panel.removeAttribute("hidden");
            else panel.setAttribute("hidden", "");
          });
          if (name === "message" && window.innerWidth <= 968) {
            /* panel visible — user taps Message CTA */
          }
        }

        tabs.addEventListener("click", (e) => {
          const btn = e.target.closest("[data-tab]");
          if (!btn || !tabs.contains(btn)) return;
          activate(btn.getAttribute("data-tab"));
        });

        // Si un onglet mobile est actif au resize desktop → revenir aux prestations
        window.addEventListener("resize", () => {
          const active = tabs.querySelector(".sq-salon-detail__tab.is-active");
          if (!active) return;
          const name = active.getAttribute("data-tab");
          if (
            window.innerWidth > 968 &&
            active.classList.contains("sq-salon-detail__tab--mobile")
          ) {
            activate("services");
          }
        });
      })();
    </script>
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html');
    res.send(require("../../services/partnero.service").injectTrackingSnippet(html));
  } catch (error) {
    console.error("[Salon Web Page] Error:", error);
    res.status(500).send("Error loading salon page");
  }
};