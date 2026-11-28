/**
 * Default Business Configuration & Clean Initial State
 * Mirrors BusinessSettings defaults in MemoModels.kt (zero dummy personal data).
 */

(function (window) {
  'use strict';

  const DEFAULT_BUSINESS_PROFILE = {
    shopNameHindi: "विशाल नर्सरी",
    shopNameEnglish: "Vishal Nursery",
    tagline: "हमारे यहाँ हर प्रकार के फूल, पेड़-पौधा जैसे-गुलाब, गुलदावदी, गेंदा, क्रोटन सब गमले में तैयार पौधा भी मिलता है।",
    phone: "",
    email: "",
    addressLine1: "ग्राम-कोटा, माँ ताराचण्डी रोड (माँ सीताराम मंदिर)",
    addressLine2: "पो०-सासाराम (रोहतास), बिहार - 821115",
    gstin: "",
    currencySymbol: "₹",
    memoPrefix: "VN-",
    nextMemoNumber: 1001,
    nextOrderNumber: 101,
    defaultTaxPercentage: 0.0,
    enableTax: false,
    taxType: "GST",
    upiVpa: "",
    upiDefaultNote: "",
    signerName: "VISHAL NURSERY",
    termsNote: "Thanks For Visiting Vishal Nurshri !! Visit Again... Thanks",
    billExportLayout: "classic_nursery",
    scanEngine: "gemini",
    translationMode: "english_with_hindi",
    rateNameStyle: "roman_with_hindi",
    geminiModel: "gemini-3.5-flash"
  };

  // Clean initial state: zero hardcoded dummy rates or customers
  const DEFAULT_PLANT_RATES = [];
  const SAMPLE_CUSTOMERS = [];

  window.SampleData = {
    DEFAULT_BUSINESS_PROFILE,
    DEFAULT_PLANT_RATES,
    SAMPLE_CUSTOMERS
  };

})(window);
