cmake_minimum_required(VERSION 3.22.1)
project(clinicnode)

# nodejs-mobile (https://github.com/nodejs-mobile/nodejs-mobile): Node.js
# built as a shared library for Android. Fetched by scripts/fetch-nodejs-mobile.mjs.
set(LIBNODE_DIR ${CMAKE_SOURCE_DIR}/../../../libnode)

# The online app (flavor "online") opens the clinic server on the internet and
# does not carry Node.js: build an empty library so libnode is not needed.
if(CLINIC_ONLINE)
    add_library(native-lib SHARED online-stub.cpp)
    return()
endif()

add_library(native-lib SHARED native-lib.cpp)
target_include_directories(native-lib PRIVATE ${LIBNODE_DIR}/include/node)

add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES IMPORTED_LOCATION ${LIBNODE_DIR}/bin/${ANDROID_ABI}/libnode.so)

find_library(log-lib log)
target_link_libraries(native-lib libnode ${log-lib})
