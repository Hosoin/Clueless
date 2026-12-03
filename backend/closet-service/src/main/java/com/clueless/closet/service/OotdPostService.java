package com.clueless.closet.service;

import com.clueless.closet.repository.OotdPostRepository;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

@Service
public class OotdPostService {

    private final OotdPostRepository posts;
    private final CommunityPhotoStorage photos;

    public OotdPostService(OotdPostRepository posts, CommunityPhotoStorage photos) {
        this.posts = posts;
        this.photos = photos;
    }

    @Transactional
    public long create(long author, String caption, MultipartFile photo) {
        return posts.insert(author, caption, upload(author, photo));
    }

    @Transactional
    public void update(long author, long id, String caption, MultipartFile photo) {
        if (photo != null && !posts.ownsVisible(author, id)) {
            throw notFound();
        }
        String key = photo == null ? null : upload(author, photo);
        if (!posts.update(author, id, caption, key)) {
            throw notFound();
        }
    }

    public void delete(long author, long id) {
        if (!posts.delete(author, id)) {
            throw notFound();
        }
    }

    public void like(long viewer, long id) {
        if (!posts.like(viewer, id)) {
            throw notFound();
        }
    }

    public void unlike(long viewer, long id) {
        if (!posts.unlike(viewer, id)) {
            throw notFound();
        }
    }

    public Image image(long viewer, long id) {
        var photo = posts.findPhoto(viewer, id).orElseThrow(OotdPostService::notFound);
        byte[] bytes = photos.read(photo.authorId(), photo.key());
        return new Image(bytes, CommunityPhotoStorage.mediaType(photo.key()));
    }

    private String upload(long author, MultipartFile photo) {
        String key = photos.upload(author, photo);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                // A failed commit can be ambiguous; never discard a potentially referenced photo.
                if (status == STATUS_ROLLED_BACK) {
                    photos.discard(key);
                }
            }
        });
        return key;
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND);
    }

    public record Image(byte[] bytes, MediaType mediaType) { }
}
