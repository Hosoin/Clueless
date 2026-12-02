FROM eclipse-temurin:21-jdk AS build
WORKDIR /build

COPY gradlew build.gradle settings.gradle ./
COPY gradle/wrapper/ gradle/wrapper/
COPY recommendation-service/src/main/ recommendation-service/src/main/

# settings.gradle에 포함된 다른 Gradle 모듈의 디렉터리가 필요합니다.
RUN mkdir closet-service \
    && ./gradlew --no-daemon :recommendation-service:bootJar

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /build/recommendation-service/build/libs/recommendation-service.jar app.jar
USER 10001:10001
EXPOSE 8082
ENTRYPOINT ["java", "-jar", "/app/app.jar"]