/*
 * Cafe Bazaar's in-app billing service, as in Bazaar's own library (Poolakey).
 * The order of the methods is the service's wire format: never reorder them.
 */
package com.android.vending.billing;

import android.os.Bundle;

interface IInAppBillingService {
    int isBillingSupported(int apiVersion, String packageName, String type);
    Bundle getSkuDetails(int apiVersion, String packageName, String type, in Bundle skusBundle);
    Bundle getBuyIntent(int apiVersion, String packageName, String sku, String type, String developerPayload);
    Bundle getPurchases(int apiVersion, String packageName, String type, String continuationToken);
    int consumePurchase(int apiVersion, String packageName, String purchaseToken);
    Bundle getBuyIntentV2(int apiVersion, String packageName, String sku, String type, String developerPayload);
    Bundle getPurchaseConfig(int apiVersion);
    Bundle getBuyIntentV3(int apiVersion, String packageName, String sku, String developerPayload, in Bundle extraData);
    Bundle checkTrialSubscription(String packageName);
    Bundle getFeatureConfig();
}
